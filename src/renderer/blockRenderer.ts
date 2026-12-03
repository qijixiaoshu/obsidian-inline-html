import type { StylePreset } from '../types/settings';
import type { DocumentBlockNode, RenderWarnings } from '../types/ir';
import {
  DEFAULT_LIST_INDENT_PX,
  clampBlankLines,
  clampDividerHeight,
  clampNonNegativePx,
  createDefaultDividerStyle,
} from '../defaults/defaultPreset';
import {
  applyListIndentStyle,
  resolveBlockStyleString,
  sanitizeCssValueForStyleAttr,
} from '../style/cssMerger';
import { resolveStyleVariables } from '../style/variableResolver';
import { resolveListItemMarker } from './listMarkerFormatter';
import {
  escapeHtmlCommentText,
  escapeHtmlText,
  extractPlainTextFromRuns,
  renderInlineRunsToHtml,
} from './inlineFlattener';

export interface RenderedBlocksOutput {
  sectionsHtml: string;
  warnings: RenderWarnings;
}

interface FormattedChunk {
  blankLinesBefore: number;
  blankLinesAfter: number;
  html: string;
}

/**
 * 将内部标准化块级 IR 序列按照给定 StylePreset 渲染为正文 HTML 片段序列
 */
export function renderIrBlocksToHtml(
  blocks: readonly DocumentBlockNode[],
  preset: StylePreset,
): RenderedBlocksOutput {
  const chunks: FormattedChunk[] = [];
  const undefinedVarsSet = new Set<string>();
  const unadaptedTypesSet = new Set<string>();
  let unadaptedCount = 0;

  for (const block of blocks) {
    if (block.kind === 'frontmatter') {
      unadaptedCount += 1;
      unadaptedTypesSet.add('frontmatter');
      const safeYaml = escapeHtmlCommentText(block.rawText.trim());
      const commentHtml = safeYaml
        ? `<!-- [Inline HTML 未适配语法: frontmatter]\n${safeYaml}\n-->`
        : `<!-- [Inline HTML 未适配语法: frontmatter] -->`;
      chunks.push({
        blankLinesBefore: 0,
        blankLinesAfter: 0,
        html: commentHtml,
      });
      continue;
    }

    if (block.kind === 'unadapted_block') {
      unadaptedCount += 1;
      unadaptedTypesSet.add(block.syntaxType);

      const fallbackCfg = preset.elements.paragraph;
      const secRes = resolveBlockStyleString(
        fallbackCfg.sectionStyle,
        preset.variables,
      );
      const pRes = resolveBlockStyleString(
        fallbackCfg.paragraphStyle,
        preset.variables,
      );
      const localUndefined = new Set<string>([
        ...secRes.undefinedVars,
        ...pRes.undefinedVars,
      ]);
      for (const v of localUndefined) undefinedVarsSet.add(v);

      const secAttr = secRes.style ? ` style="${secRes.style}"` : '';
      const pAttr = pRes.style ? ` style="${pRes.style}"` : '';

      const renderedParagraphs = block.paragraphs.map((paraText) => {
        const escapedLines = paraText
          .split(/\r?\n/)
          .map((l) => escapeHtmlText(l))
          .join('<br>');
        return `<section${secAttr}>\n  <p${pAttr}>${escapedLines}</p>\n</section>`;
      });

      const warningLines: string[] = [];
      for (const uv of localUndefined) {
        warningLines.push(`<!-- [Inline HTML 警告: 未定义样式变量 {${escapeHtmlCommentText(uv)}}] -->`);
      }
      warningLines.push(`<!-- [Inline HTML 未适配语法: ${block.syntaxType}] -->`);

      chunks.push({
        blankLinesBefore: clampBlankLines(fallbackCfg.blankLinesBefore),
        blankLinesAfter: clampBlankLines(fallbackCfg.blankLinesAfter),
        html: [...warningLines, ...renderedParagraphs].join('\n'),
      });
      continue;
    }

    if (block.kind === 'divider') {
      const divConfig = preset.elements.divider;
      const before = clampBlankLines(divConfig.blankLinesBefore);
      const after = clampBlankLines(divConfig.blankLinesAfter);

      if (divConfig.exportAsComment) {
        chunks.push({
          blankLinesBefore: before,
          blankLinesAfter: after,
          html: '<!-- -->',
        });
        continue;
      }

      const dStyle = divConfig.dividerStyle ?? createDefaultDividerStyle();
      const rawColor = dStyle.color?.trim() || '#E5E5E5';
      const colorResolved = resolveStyleVariables(rawColor, preset.variables);
      for (const v of colorResolved.undefinedVars) {
        undefinedVarsSet.add(v);
      }

      const safeColor =
        sanitizeCssValueForStyleAttr(colorResolved.resolved) || '#E5E5E5';
      const heightPx = clampDividerHeight(dStyle.height, 1);
      const paddingXPx = clampNonNegativePx(dStyle.paddingX, 0, 200);
      const marginYPx = clampNonNegativePx(dStyle.marginY, 16, 200);

      const outerStyle = `margin: ${marginYPx}px 0; padding: 0 ${paddingXPx}px; box-sizing: border-box;`;
      const innerStyle = `height: ${heightPx}px; background-color: ${safeColor}; font-size: 0; line-height: 0;`;
      const divHtml = `<section style="${outerStyle}">\n  <section style="${innerStyle}"></section>\n</section>`;

      const prefixWarnings = colorResolved.undefinedVars.map(
        (uv) =>
          `<!-- [Inline HTML 警告: 未定义样式变量 {${escapeHtmlCommentText(uv)}}] -->`,
      );

      chunks.push({
        blankLinesBefore: before,
        blankLinesAfter: after,
        html:
          prefixWarnings.length > 0
            ? `${prefixWarnings.join('\n')}\n${divHtml}`
            : divHtml,
      });
      continue;
    }

    if (block.kind === 'list_group') {
      const rootCfg = preset.elements[block.rootElementType];
      const before = clampBlankLines(rootCfg.blankLinesBefore);
      const after = clampBlankLines(rootCfg.blankLinesAfter);

      if (rootCfg.exportAsComment) {
        const commentLines = block.items.map((entry) => {
          const entryCfg = preset.elements[entry.elementType];
          const listMarker = resolveListItemMarker(
            entry.elementType,
            entryCfg,
            entry.listMeta,
          );
          const depth = Math.max(0, Math.floor(entry.listMeta.depth ?? 0));
          const indentSpaces = '  '.repeat(depth);
          return `${indentSpaces}${extractPlainTextFromRuns(entry.runs, listMarker.prefixWithSpace)}`;
        });
        const safeComment = escapeHtmlCommentText(commentLines.join('\n'));
        chunks.push({
          blankLinesBefore: before,
          blankLinesAfter: after,
          html: safeComment.length > 0 ? `<!-- ${safeComment} -->` : '<!-- -->',
        });
        continue;
      }

      const secRes = resolveBlockStyleString(
        rootCfg.sectionStyle,
        preset.variables,
      );
      const groupUndefinedSet = new Set<string>(secRes.undefinedVars);
      const indentUnit = clampNonNegativePx(
        preset.listIndentPx ?? DEFAULT_LIST_INDENT_PX,
        DEFAULT_LIST_INDENT_PX,
        200,
      );

      const paragraphTags: string[] = [];
      for (const entry of block.items) {
        const entryCfg = preset.elements[entry.elementType];
        const pRes = resolveBlockStyleString(
          entryCfg.paragraphStyle,
          preset.variables,
        );
        for (const v of pRes.undefinedVars) {
          groupUndefinedSet.add(v);
        }

        const listMarker = resolveListItemMarker(
          entry.elementType,
          entryCfg,
          entry.listMeta,
        );
        let markerStyle = '';
        if (listMarker.rawColor) {
          const markerColorRes = resolveStyleVariables(
            listMarker.rawColor,
            preset.variables,
          );
          for (const v of markerColorRes.undefinedVars) {
            groupUndefinedSet.add(v);
          }
          const safeMarkerColor = sanitizeCssValueForStyleAttr(
            markerColorRes.resolved,
          );
          if (safeMarkerColor) {
            markerStyle = `color: ${safeMarkerColor};`;
          }
        }

        const depth = Math.max(0, Math.floor(entry.listMeta.depth ?? 0));
        const pStyleStr = applyListIndentStyle(pRes.style, depth * indentUnit);

        const inlineRes = renderInlineRunsToHtml(
          entry.runs,
          entryCfg.inlineStyles,
          preset.variables,
          listMarker.prefixWithSpace,
          markerStyle,
        );
        for (const v of inlineRes.undefinedVars) {
          groupUndefinedSet.add(v);
        }
        if (inlineRes.unadaptedInlineCount > 0) {
          unadaptedCount += inlineRes.unadaptedInlineCount;
          for (const t of inlineRes.unadaptedInlineTypes) {
            unadaptedTypesSet.add(t);
          }
        }

        const pAttr = pStyleStr ? ` style="${pStyleStr}"` : '';
        paragraphTags.push(`  <p${pAttr}>${inlineRes.innerHtml}</p>`);
      }

      for (const v of groupUndefinedSet) {
        undefinedVarsSet.add(v);
      }

      const secAttr = secRes.style ? ` style="${secRes.style}"` : '';
      const sectionTag = `<section${secAttr}>\n${paragraphTags.join('\n')}\n</section>`;
      const warningComments = Array.from(groupUndefinedSet).map(
        (uv) =>
          `<!-- [Inline HTML 警告: 未定义样式变量 {${escapeHtmlCommentText(uv)}}] -->`,
      );

      chunks.push({
        blankLinesBefore: before,
        blankLinesAfter: after,
        html:
          warningComments.length > 0
            ? `${warningComments.join('\n')}\n${sectionTag}`
            : sectionTag,
      });
      continue;
    }

    // 非列表文本类块级元素（paragraph / h1..h6 / blockquote）
    const elemConfig = preset.elements[block.elementType];
    const before = clampBlankLines(elemConfig.blankLinesBefore);
    const after = clampBlankLines(elemConfig.blankLinesAfter);

    if (elemConfig.exportAsComment) {
      const plainBody = extractPlainTextFromRuns(block.runs);
      const safeComment = escapeHtmlCommentText(plainBody);
      chunks.push({
        blankLinesBefore: before,
        blankLinesAfter: after,
        html: safeComment.length > 0 ? `<!-- ${safeComment} -->` : '<!-- -->',
      });
      continue;
    }

    const secRes = resolveBlockStyleString(
      elemConfig.sectionStyle,
      preset.variables,
    );
    const pRes = resolveBlockStyleString(
      elemConfig.paragraphStyle,
      preset.variables,
    );

    const inlineRes = renderInlineRunsToHtml(
      block.runs,
      elemConfig.inlineStyles,
      preset.variables,
    );

    const blockUndefinedSet = new Set<string>([
      ...secRes.undefinedVars,
      ...pRes.undefinedVars,
      ...inlineRes.undefinedVars,
    ]);
    for (const v of blockUndefinedSet) {
      undefinedVarsSet.add(v);
    }

    if (inlineRes.unadaptedInlineCount > 0) {
      unadaptedCount += inlineRes.unadaptedInlineCount;
      for (const t of inlineRes.unadaptedInlineTypes) {
        unadaptedTypesSet.add(t);
      }
    }

    const secAttr = secRes.style ? ` style="${secRes.style}"` : '';
    const pAttr = pRes.style ? ` style="${pRes.style}"` : '';
    const sectionTag = `<section${secAttr}>\n  <p${pAttr}>${inlineRes.innerHtml}</p>\n</section>`;

    const warningComments = Array.from(blockUndefinedSet).map(
      (uv) =>
        `<!-- [Inline HTML 警告: 未定义样式变量 {${escapeHtmlCommentText(uv)}}] -->`,
    );

    chunks.push({
      blankLinesBefore: before,
      blankLinesAfter: after,
      html:
        warningComments.length > 0
          ? `${warningComments.join('\n')}\n${sectionTag}`
          : sectionTag,
    });
  }

  // 按 PRD 3.4 公式精确拼接源码上下空行（纯换行符 \n，严禁生成 <br> 或空 <p>）
  const renderedSections = chunks
    .map(
      (c) =>
        `${'\n'.repeat(c.blankLinesBefore)}${c.html}${'\n'.repeat(c.blankLinesAfter)}`,
    )
    .join('\n');

  return {
    sectionsHtml: renderedSections,
    warnings: {
      undefinedVariables: Array.from(undefinedVarsSet),
      unadaptedCount,
      unadaptedTypes: Array.from(unadaptedTypesSet),
    },
  };
}

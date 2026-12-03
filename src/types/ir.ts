import type { BlockElementType, InlineFormatType } from './settings';

export type RawInlineMark = 'bold' | 'italic' | 'strikethrough' | 'highlight';

export type UnadaptedInlineType =
  | 'inline_code'
  | 'link'
  | 'wikilink'
  | 'inline_image'
  | 'inline_math'
  | 'inline_html';

export type UnadaptedBlockType =
  | 'frontmatter'
  | 'code_block'
  | 'table'
  | 'image'
  | 'callout'
  | 'html_block'
  | 'math_block'
  | 'footnote';

export type InlineRunNode =
  | {
      kind: 'text';
      text: string;
      /** 已经过粗斜体语义归约后的格式集合 */
      marks: Set<InlineFormatType>;
    }
  | {
      kind: 'break';
    }
  | {
      kind: 'unadapted_inline';
      syntaxType: UnadaptedInlineType;
      text: string;
    };

export type ListElementType = 'unorderedList' | 'orderedList' | 'taskList';

export interface ListItemMeta {
  /** 列表嵌套层级深度（顶层一级列表为 0，二级嵌套为 1，三级嵌套为 2……） */
  depth?: number;
  /** 同一列表项内第 2 段及后续段落不重复补入列表符号 */
  suppressSymbol?: boolean;
  /** orderedList 专属：当前项在列表中的编号（从 start 起算） */
  orderIndex?: number;
  /** taskList 专属：是否已完成 */
  checked?: boolean;
}

export interface ListItemParagraphNode {
  elementType: ListElementType;
  runs: InlineRunNode[];
  listMeta: ListItemMeta;
}

export type DocumentBlockNode =
  | {
      kind: 'adapted';
      elementType: Exclude<BlockElementType, 'divider' | ListElementType>;
      runs: InlineRunNode[];
    }
  | {
      kind: 'list_group';
      /** 最外层一级列表项的类型（控制外层 <section> 样式、源码上下空行与转注释） */
      rootElementType: ListElementType;
      /** 该一级列表项及其所有嵌套子级列表项按阅读顺序排列的 <p> 条目序列 */
      items: ListItemParagraphNode[];
    }
  | {
      kind: 'divider';
    }
  | {
      kind: 'frontmatter';
      rawText: string;
    }
  | {
      kind: 'unadapted_block';
      syntaxType: Exclude<UnadaptedBlockType, 'frontmatter'>;
      /** 降级保留的可读纯文本段落列表（段内换行用 \n 表示） */
      paragraphs: string[];
    };

export interface RenderWarnings {
  /** 去重后的未定义样式变量名称列表 */
  undefinedVariables: string[];
  /** 未适配语法出现总次数 */
  unadaptedCount: number;
  /** 去重后的未适配语法类型列表 */
  unadaptedTypes: string[];
}

export interface RenderDocumentResult {
  /** 仅正文片段（不含 html/head/body 外壳，供源码预览或测试断言使用） */
  sectionsHtml: string;
  /** 完整 HTML5 文档 */
  fullHtml: string;
  /** 转换告警统计 */
  warnings: RenderWarnings;
}

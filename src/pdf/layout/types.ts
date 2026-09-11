export interface CreateLayoutOptions {
  readonly generatedAt: string;
  readonly timeZone: string;
  readonly totalsSource: string;
  readonly signal: AbortSignal;
  readonly deadlineAt: number;
}

export interface PdfLayout {
  readonly doc: PDFKit.PDFDocument;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly contentWidth: number;
  readonly generatedAt: string;
  readonly generatedAtLabel: string;
  readonly timeZone: string;
  readonly totalsSource: string;
  readonly signal: AbortSignal;
  readonly deadlineAt: number;
  pageCount: number;
  failure: unknown | null;
  footerDrawnForPage: number;
}

export type PdfFont = "regular" | "bold";

export interface HeaderOptions {
  readonly title: string;
  readonly lines: readonly string[];
}

export interface TotalsItem {
  readonly label: string;
  readonly value: string;
}

type TextAlignment = "left" | "center" | "right" | "justify";

export interface ZebraRowOptions {
  readonly columns: readonly string[];
  readonly widths: readonly number[];
  readonly rowIndex: number;
  readonly header?: boolean;
  readonly alignments?: readonly TextAlignment[];
  readonly repeatHeader?: {
    readonly columns: readonly string[];
    readonly alignments?: readonly TextAlignment[];
  };
}

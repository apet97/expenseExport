import type { ApprovalContext, ApprovalItem } from "../domain/model.js";
import { formatInstantReadable } from "../domain/time.js";
import {
  BOLD_FONT,
  DARK,
  GREY,
  REGULAR_FONT,
  drawZebraRow,
  ensureRenderActive,
  ensureSpace,
  sanitizeForPdf,
  type PdfLayout,
} from "./layout.js";

export interface RenderOptions {
  readonly generatedAt: string;
  readonly signal: AbortSignal;
  readonly deadlineAt: number;
}

function approvalState(state: ApprovalItem["state"]): string {
  if (state === "PENDING") return "Pending";
  if (state === "APPROVED") return "Approved";
  if (state === "REJECTED") return "Rejected";
  return "Withdrawn";
}

export function exactApprovalLine(context: ApprovalContext): string {
  if (!context.approvalsAvailable) {
    return "Approval data unavailable because Approvals is not enabled.";
  }
  const latest = context.exactApprovalHistory[0];
  return latest === undefined
    ? "No exact approval request found for this period."
    : `Latest exact approval: ${approvalState(latest.state)}`;
}

export interface WriteTextOptions {
  readonly bold?: boolean;
  readonly size?: number;
  readonly color?: string;
  readonly gapAfter?: number;
  readonly indent?: number;
}

export function writeText(
  layout: PdfLayout,
  text: string,
  options: WriteTextOptions = {},
): void {
  ensureRenderActive(layout);
  const font = options.bold ? "bold" : "regular";
  const indent = options.indent ?? 0;
  const width = layout.contentWidth - indent;
  layout.doc.font(options.bold ? BOLD_FONT : REGULAR_FONT).fontSize(options.size ?? 9);
  const safe = sanitizeForPdf(layout, text, font);
  const height = layout.doc.heightOfString(safe, { width });
  ensureSpace(layout, height + (options.gapAfter ?? 3));
  layout.doc
    .fillColor(options.color ?? DARK)
    .text(safe, layout.left + indent, layout.doc.y, { width });
  layout.doc.y += options.gapAfter ?? 3;
}

const APPROVAL_WIDTHS = [0.14, 0.24, 0.12, 0.22, 0.28] as const;
const APPROVAL_HEADER = {
  columns: ["Submission", "Period", "Status", "Updated", "By"],
  alignments: ["left", "left", "left", "left", "left"],
} as const;

function approvalRowColumns(
  item: ApprovalItem,
  label: string,
  timeZone: string,
): readonly string[] {
  return [
    label,
    `${item.startDate} — ${item.endDate}`,
    approvalState(item.state),
    item.updatedAt === null ? "—" : formatInstantReadable(item.updatedAt, timeZone),
    item.updatedByUserName === "" ? "—" : item.updatedByUserName,
  ];
}

export function drawApprovalContext(layout: PdfLayout, context: ApprovalContext): void {
  writeText(layout, "Approval context", { bold: true, size: 12, gapAfter: 5 });
  if (!context.approvalsAvailable) {
    writeText(layout, "Approval data unavailable because Approvals is not enabled.");
    return;
  }
  if (context.exactApprovalHistory.length === 0) {
    writeText(layout, "No exact approval request found for this period.");
  }

  const rows: readonly { readonly item: ApprovalItem; readonly label: string }[] = [
    ...context.exactApprovalHistory.map((item, index) => ({
      item,
      label: index === 0 ? "Latest exact" : "Exact",
    })),
    ...context.overlappingApprovals.map((item) => ({ item, label: "Overlapping" })),
  ];
  if (rows.length > 0) {
    drawZebraRow(layout, {
      columns: APPROVAL_HEADER.columns,
      widths: APPROVAL_WIDTHS,
      rowIndex: 0,
      header: true,
      alignments: APPROVAL_HEADER.alignments,
    });
    rows.forEach(({ item, label }, rowIndex) => {
      ensureRenderActive(layout);
      drawZebraRow(layout, {
        columns: approvalRowColumns(item, label, layout.timeZone),
        widths: APPROVAL_WIDTHS,
        rowIndex,
        alignments: APPROVAL_HEADER.alignments,
        repeatHeader: APPROVAL_HEADER,
      });
      if (item.note !== "") {
        writeText(layout, `Note: ${item.note}`, { color: GREY, size: 7, indent: 12, gapAfter: 2 });
      }
    });
  }

  if (rows.some(({ item }) => item.state === "REJECTED")) {
    writeText(layout, "Rejected approval history can be incomplete.", { color: GREY });
  }
  if (context.invalidApprovalCount > 0) {
    writeText(
      layout,
      `${context.invalidApprovalCount} invalid approval context item(s) were omitted.`,
      { color: GREY },
    );
  }
  layout.doc.y += 6;
}

export function drawWarnings(layout: PdfLayout, warnings: readonly string[]): void {
  if (warnings.length === 0) return;
  writeText(layout, "Warnings", { bold: true, size: 11 });
  for (const warning of warnings) {
    ensureRenderActive(layout);
    writeText(layout, `• ${warning}`, { color: GREY });
  }
}

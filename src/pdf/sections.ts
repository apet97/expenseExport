import type { ApprovalContext, ApprovalItem } from "../domain/model.js";
import {
  BOLD_FONT,
  DARK,
  GREY,
  REGULAR_FONT,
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
}

export function writeText(
  layout: PdfLayout,
  text: string,
  options: WriteTextOptions = {},
): void {
  ensureRenderActive(layout);
  const font = options.bold ? "bold" : "regular";
  layout.doc.font(options.bold ? BOLD_FONT : REGULAR_FONT).fontSize(options.size ?? 9);
  const safe = sanitizeForPdf(layout, text, font);
  const height = layout.doc.heightOfString(safe, { width: layout.contentWidth });
  ensureSpace(layout, height + (options.gapAfter ?? 3));
  layout.doc
    .fillColor(options.color ?? DARK)
    .text(safe, layout.left, layout.doc.y, { width: layout.contentWidth });
  layout.doc.y += options.gapAfter ?? 3;
}

function approvalDescription(item: ApprovalItem, prefix: string): string {
  const updated = item.updatedAt ?? "update time unavailable";
  const actor = item.updatedByUserName === "" ? "actor unavailable" : item.updatedByUserName;
  return `${prefix}: ${item.startDate} — ${item.endDate} — ${approvalState(item.state)} — ${updated} — ${actor}`;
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
  context.exactApprovalHistory.forEach((item, index) => {
    ensureRenderActive(layout);
    writeText(
      layout,
      approvalDescription(item, index === 0 ? "Latest observed exact submission" : "Exact submission"),
    );
    if (item.note !== "") writeText(layout, `Note: ${item.note}`, { color: GREY });
  });
  for (const item of context.overlappingApprovals) {
    ensureRenderActive(layout);
    writeText(layout, approvalDescription(item, "Overlapping submission"));
    if (item.note !== "") writeText(layout, `Note: ${item.note}`, { color: GREY });
  }
  writeText(layout, "Rejected approval history can be incomplete.", { color: GREY });
  if (context.invalidApprovalCount > 0) {
    writeText(
      layout,
      `${context.invalidApprovalCount} invalid approval context item(s) were omitted.`,
      { color: GREY },
    );
  }
}

export function drawWarnings(layout: PdfLayout, warnings: readonly string[]): void {
  if (warnings.length === 0) return;
  writeText(layout, "Warnings", { bold: true, size: 11 });
  for (const warning of warnings) {
    ensureRenderActive(layout);
    writeText(layout, `• ${warning}`, { color: GREY });
  }
}

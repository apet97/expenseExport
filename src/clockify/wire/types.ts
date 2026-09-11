import type {
  ApprovalRequestType,
  ApprovalState,
  Capabilities,
  NormalizedTimeEntry,
  NormalizedUser,
  NormalizedWorkspace,
  WeekStart,
} from "../../domain/model.js";

export interface ExpectedClockifyIds {
  readonly userId: string;
  readonly workspaceId: string;
}

export interface UserNormalization {
  readonly user: NormalizedUser;
  readonly warning?: string;
}

export interface WorkspaceNormalization {
  readonly workspace: NormalizedWorkspace;
  readonly capabilities: Capabilities;
}

export type TimeEntryNormalization =
  | { readonly kind: "running"; readonly id: string }
  | { readonly kind: "entry"; readonly entry: NormalizedTimeEntry };

export interface WireApproval {
  readonly id: string;
  readonly ownerUserId: string;
  readonly type: ApprovalRequestType;
  readonly rangeStart: string;
  readonly rangeEnd: string;
  readonly state: ApprovalState;
  readonly updatedAt: string | null;
  readonly updatedAtInvalid: boolean;
  readonly actor: string;
  readonly note: string;
  readonly trackedTime: string | null;
  readonly approvedTime: string | null;
  readonly billableTime: string | null;
  readonly breakTime: string | null;
  readonly billableAmount: number | null;
  readonly costAmount: number | null;
  readonly expenseTotal: number | null;
}

export type ApprovalDurationField =
  | "trackedTime"
  | "approvedTime"
  | "billableTime"
  | "breakTime";

export type ApprovalNormalization =
  | { readonly kind: "valid"; readonly approval: WireApproval }
  | { readonly kind: "invalid" };

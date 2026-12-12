import type { Role, UserStatus } from '@ew/contracts';
import type { Calendar, Data, Definition, OrgUser, StepButton } from '@ew/engine';

export interface Me { id: string; name: string; email: string; role: Role; status: UserStatus; company: string; departmentId: string | null }
export interface Member { id: string; name: string; email: string; role: Role; status: UserStatus; managerId: string | null; departmentId: string | null; joinedAt: string | null }
export interface Department { id: string; name: string; headId: string | null }
export interface Company { id: string; name: string; calendar: Calendar }
export interface OrgInfo { users: OrgUser[]; departments: Department[] }

export type TicketStatus = 'draft' | 'running' | 'needs_info' | 'completed' | 'rejected' | 'cancelled';
export interface Brief { id: string; code: string | null; title: string; status: TicketStatus; nodeId: string | null; nodeName: string | null }
export interface Task { id: string; nodeId: string; name: string; kind: 'approve' | 'work' | 'supplement'; userId: string; openedAt: string; dueAt: string | null; overdue: boolean }
export interface HomeTask extends Task { onBehalfOf: string | null; ticketId: string; code: string; title: string; templateName: string; amount: string | null; buttons: StepButton[]; needsInput: boolean }
export interface HomeTicket extends Brief { templateName: string; waiting: string[]; since: string | null; updatedAt: string }
export interface TicketListItem extends Brief { templateName: string; creatorId: string; submittedAt: string | null; since: string | null; waiting: string[]; overdue: boolean }
export interface HistoryItem { id: number; at: string; type: string; userId: string | null; nodeId: string | null; nodeName: string | null; button: string | null; reason: string | null; details: Record<string, unknown> | null; signatureId?: string | null }
export interface FileInfo { id: string; name: string; mime: string; size: number; uploadedBy?: string; createdAt?: string }
export interface Comment { id: string; userId: string; body: string; fileIds: string[]; createdAt: string }
export interface TicketDetail extends Brief {
  templateId: string; templateName: string; creatorId: string; ownerId: string;
  submittedAt: string | null; finishedAt: string | null; since: string | null;
  definition: Definition; data: Data; tasks: Task[]; myTask: (Task & { onBehalfOf: string | null }) | null; history: HistoryItem[]; comments: Comment[]; files: FileInfo[];
  can: { withdraw: boolean; manage: boolean; copy: boolean };
}
export interface TemplateInfo { id: string; code: string; name: string; description: string; status: 'draft' | 'active' | 'paused'; ownerId: string; departmentIds: string[] | null; published: boolean; hasChanges: boolean; updatedAt: string }
export interface TemplateDetail extends TemplateInfo { draft: Definition; revision: number; versions: { number: number; publishedAt: string; publishedBy: string }[] }
export interface StuckGroup {
  templateId: string; name: string; total: number; overdue: number;
  steps: { nodeId: string; nodeName: string; count: number; overdue: number; oldest: { id: string; code: string; title: string; since: string }; holders: string[] }[];
}
export interface Notification { id: number; type: string; link: string; title: string; body: string; createdAt: string; read: boolean }

export interface Home {
  tasks: HomeTask[]; tickets: HomeTicket[];
  reports: { id: string; periodStart: string; periodEnd: string; dueAt: string }[];
  delegation: { delegateId: string; endsOn: string } | null;
}
export interface Delegation { id: string; userId: string; delegateId: string; startsOn: string; endsOn: string }
export interface WorkReportBrief { id: string; userId: string; departmentId: string; periodStart: string; periodEnd: string; dueAt: string; status: 'pending' | 'submitted'; submittedAt: string | null; late: boolean }
export interface WorkReport extends WorkReportBrief { done: string; blocked: string; plan: string; excluded: string[]; items: { ticketId: string; code: string; title: string; steps: string }[] }
export interface ReportDepartment { id: string; name: string; setting: { enabled: boolean; frequency: 'day' | 'week'; dueTime: string; dueWeekday: number } }
interface Tally { done: number; withDue: number; onTime: number; open: number; overdue: number; returned: number; avgMinutes: number | null }
export interface StatsSummary {
  tickets: { submitted: number; completed: number; rejected: number; cancelled: number; avgMinutes: number | null };
  weekly: boolean; dayMinutes: number; templates: { id: string; name: string }[]; trend: { date: string; submitted: number; completed: number }[];
  people: (Tally & { userId: string })[]; steps: (Tally & { key: string; name: string; templateName: string })[];
}

export type AdminNoteTag = 'note' | 'alert';

export const MIN_ADMIN_NOTE_LENGTH = 2;
export const MAX_ADMIN_NOTE_LENGTH = 500;

export const ADMIN_NOTE_TAG_LABELS: Record<AdminNoteTag, string> = {
  note: 'ملاحظة',
  alert: 'تنبيه',
};

export interface AdminPassengerNote {
  id: string;
  senderUid: string;
  senderName: string;
  senderRole: 'admin';
  recipientUid: string;
  recipientRole: 'passenger';
  body: string;
  tag: AdminNoteTag;
  read: boolean;
  readAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConfirmDialogRow {
  label: string;
  value: string;
  mono?: boolean;
}

export interface ConfirmDialogOptions {
  title: string;
  description?: string;
  rows?: ConfirmDialogRow[];
  note?: string;
  badgeLabel?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'primary' | 'danger';
  onConfirm: () => void | Promise<void>;
  onCancel?: () => void;
}

export interface ConfirmDialogState extends ConfirmDialogOptions {
  id: string;
}

type Listener = (dialog: ConfirmDialogState | null) => void;

let activeDialog: ConfirmDialogState | null = null;
let seq = 0;
const listeners = new Set<Listener>();

function emit() {
  listeners.forEach((listener) => listener(activeDialog));
}

export function showConfirmDialog(options: ConfirmDialogOptions): void {
  activeDialog = {
    ...options,
    id: `dds-confirm-${Date.now()}-${++seq}`,
  };
  emit();
}

export function closeConfirmDialog(): void {
  activeDialog = null;
  emit();
}

export function subscribeConfirmDialog(listener: Listener): () => void {
  listeners.add(listener);
  listener(activeDialog);
  return () => {
    listeners.delete(listener);
  };
}

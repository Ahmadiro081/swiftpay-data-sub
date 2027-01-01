export {
  formatCompactNaira,
  formatDateTime,
  formatKobo,
  formatNaira,
  formatShortDate,
} from '../utils/formatters';

export const DS_COLORS = {
  navy: '#0B1F4A',
  primary: '#2563EB',
  primaryHover: '#1D4ED8',
  primarySoft: '#EFF6FF',
  background: '#F8FAFC',
  card: '#FFFFFF',
  border: '#E5E7EB',
  inputBorder: '#D1D5DB',
  text: '#111827',
  muted: '#6B7280',
  success: '#16A34A',
  successSoft: '#DCFCE7',
  danger: '#DC2626',
  dangerSoft: '#FEE2E2',
  warning: '#EA580C',
  warningSoft: '#FFEDD5',
} as const;

export const DS_RADIUS = {
  card: 'rounded-[16px]',
  control: 'rounded-[12px]',
  small: 'rounded-[8px]',
} as const;

export const DS_ICON_STROKE = 1.85;

export {
  formatCompactNaira,
  formatDateTime,
  formatKobo,
  formatNaira,
  formatShortDate,
} from '../utils/formatters';

export const DS_COLORS = {
  dark: '#0C1F1A',
  navy: '#0C1F1A',
  primary: '#059669',
  primaryHover: '#047857',
  primarySoft: '#ECFDF5',
  accent: '#84CC16',
  background: '#F7F8F7',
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
  card: 'rounded-[20px]',
  control: 'rounded-[14px]',
  small: 'rounded-full',
} as const;

export const DS_ICON_STROKE = 1.85;

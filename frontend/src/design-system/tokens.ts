export {
  formatCompactNaira,
  formatDateTime,
  formatKobo,
  formatNaira,
  formatShortDate,
} from '../utils/formatters';

export const DS_COLORS = {
  dark: '#071633',
  navy: '#071633',
  darkCard: '#0D1F42',
  darkBorder: '#1E3A6E',
  primary: '#0B3CFF',
  primaryHover: '#0930CC',
  primarySoft: '#EAF0FF',
  primarySoftDark: '#12295E',
  accent: '#00C2FF',
  background: '#F6F8FF',
  card: '#FFFFFF',
  border: '#E2E8F0',
  inputBorder: '#CBD5E1',
  text: '#0A1633',
  textDark: '#FFFFFF',
  muted: '#64748B',
  mutedDark: '#94A3B8',
  success: '#16A34A',
  successSoft: '#DCFCE7',
  danger: '#DC2626',
  dangerSoft: '#FEE2E2',
  warning: '#F59E0B',
  warningSoft: '#FEF3C7',
} as const;

export const DS_RADIUS = {
  card: 'rounded-[20px]',
  control: 'rounded-[14px]',
  small: 'rounded-full',
} as const;

export const DS_ICON_STROKE = 1.85;

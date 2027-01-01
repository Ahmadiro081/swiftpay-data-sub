import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatCompactNaira, formatNaira } from '../../utils/formatters';

const TOOLTIP_STYLE = {
  borderRadius: '14px',
  border: '1px solid #E5EAF2',
  boxShadow: '0 10px 28px rgba(16, 29, 53, 0.08)',
  fontSize: '12px',
  backgroundColor: '#FFFFFF',
  color: '#101D35',
};

export function CustomerSpendingChart({
  data,
  heightClass = 'h-64',
}: {
  data: { day: string; dataSpend: number; airtimeSpend: number }[];
  heightClass?: string;
}) {
  return (
    <div className={`${heightClass} w-full`}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="custDataFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#2474E8" stopOpacity={0.22} />
              <stop offset="95%" stopColor="#2474E8" stopOpacity={0} />
            </linearGradient>
            <linearGradient id="custAirtimeFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#0891B2" stopOpacity={0.18} />
              <stop offset="95%" stopColor="#0891B2" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#E5EAF2" vertical={false} />
          <XAxis dataKey="day" tick={{ fontSize: 12, fill: '#64748B' }} axisLine={false} tickLine={false} />
          <YAxis
            tickFormatter={(v) => formatCompactNaira(Number(v))}
            tick={{ fontSize: 11, fill: '#64748B' }}
            axisLine={false}
            tickLine={false}
            width={56}
          />
          <Tooltip
            formatter={(val, name) => [
              formatNaira(Number(val)),
              name === 'dataSpend' ? 'Data Bundles' : 'Airtime Top-ups',
            ]}
            contentStyle={TOOLTIP_STYLE}
          />
          <Area
            type="monotone"
            dataKey="dataSpend"
            stroke="#059669"
            strokeWidth={2.4}
            fill="url(#custDataFill)"
          />
          <Area
            type="monotone"
            dataKey="airtimeSpend"
            stroke="#0891B2"
            strokeWidth={2.2}
            fill="url(#custAirtimeFill)"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function RevenueVolumeChart({
  data,
}: {
  data: { month: string; volume: number; revenue: number }[];
}) {
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="volumeFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#059669" stopOpacity={0.18} />
              <stop offset="95%" stopColor="#059669" stopOpacity={0} />
            </linearGradient>
            <linearGradient id="revFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#14B8A6" stopOpacity={0.22} />
              <stop offset="95%" stopColor="#14B8A6" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#E5EAF2" vertical={false} />
          <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#64748B' }} axisLine={false} tickLine={false} />
          <YAxis
            tickFormatter={(v) => formatCompactNaira(Number(v))}
            tick={{ fontSize: 11, fill: '#64748B' }}
            axisLine={false}
            tickLine={false}
            width={64}
          />
          <Tooltip
            formatter={(val, name) => [
              formatNaira(Number(val)),
              name === 'volume' ? 'Transaction Volume' : 'Platform Revenue',
            ]}
            contentStyle={TOOLTIP_STYLE}
          />
          <Area
            type="monotone"
            dataKey="volume"
            stroke="#059669"
            strokeWidth={2.2}
            fill="url(#volumeFill)"
          />
          <Area
            type="monotone"
            dataKey="revenue"
            stroke="#14B8A6"
            strokeWidth={2.2}
            fill="url(#revFill)"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function CustomerGrowthChart({
  data,
}: {
  data: { month: string; customers: number; transactions: number }[];
}) {
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#E5EAF2" vertical={false} />
          <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#64748B' }} axisLine={false} tickLine={false} />
          <YAxis tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} width={44} />
          <Tooltip contentStyle={TOOLTIP_STYLE} />
          <Bar dataKey="customers" name="Registered Users" fill="#0891B2" radius={[8, 8, 0, 0]} maxBarSize={36} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function NetworkDistributionChart({
  data,
}: {
  data: { name: string; share: number; volume: number; color: string }[];
}) {
  const paletteMap: Record<string, string> = {
    MTN: '#F4B942',
    Airtel: '#059669',
    Glo: '#14B8A6',
    '9mobile': '#006B4D',
  };

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 items-center gap-4">
      <div className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={data}
              dataKey="share"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius={52}
              outerRadius={80}
              paddingAngle={3}
            >
              {data.map((entry) => (
                <Cell key={entry.name} fill={paletteMap[entry.name] || entry.color} />
              ))}
            </Pie>
            <Tooltip
              formatter={(value) => [`${value}%`, 'Network Share']}
              contentStyle={TOOLTIP_STYLE}
            />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <div className="space-y-3">
        {data.map((item) => {
          const dotColor = paletteMap[item.name] || item.color;
          return (
            <div key={item.name} className="flex items-center justify-between text-sm">
              <div className="flex items-center gap-2.5">
                <span
                  className="h-3 w-3 rounded-xs shrink-0"
                  style={{ backgroundColor: dotColor }}
                />
                <span className="font-medium text-[#101D35]">{item.name}</span>
              </div>
              <div className="text-right font-mono tabular-nums text-xs">
                <span className="font-semibold text-[#101D35]">{item.share}%</span>
                <span className="text-slate-400 mx-1.5">·</span>
                <span className="text-[#64748B]">{formatCompactNaira(item.volume)}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ServicePerformanceChart({
  data,
}: {
  data: { service: string; count: number; revenue: number }[];
}) {
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 10, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#E5EAF2" horizontal={false} />
          <XAxis
            type="number"
            tickFormatter={(v) => formatCompactNaira(Number(v))}
            tick={{ fontSize: 11, fill: '#64748B' }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            type="category"
            dataKey="service"
            tick={{ fontSize: 12, fill: '#101D35', fontWeight: 500 }}
            axisLine={false}
            tickLine={false}
            width={82}
          />
          <Tooltip
            formatter={(val) => [formatNaira(Number(val)), 'Transaction Volume']}
            contentStyle={TOOLTIP_STYLE}
          />
          <Bar dataKey="revenue" fill="#059669" radius={[0, 8, 8, 0]} barSize={22} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ResellerSalesChart({
  data,
}: {
  data: { day: string; sales: number; profit: number; orders: number }[];
}) {
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#E5EAF2" vertical={false} />
          <XAxis dataKey="day" tick={{ fontSize: 12, fill: '#64748B' }} axisLine={false} tickLine={false} />
          <YAxis
            tickFormatter={(v) => formatCompactNaira(Number(v))}
            tick={{ fontSize: 11, fill: '#64748B' }}
            axisLine={false}
            tickLine={false}
            width={62}
          />
          <Tooltip
            formatter={(val, name) => [
              formatNaira(Number(val)),
              name === 'sales' ? 'Wholesale Sales' : 'Estimated Profit',
            ]}
            contentStyle={TOOLTIP_STYLE}
          />
          <Bar dataKey="sales" fill="#059669" radius={[8, 8, 0, 0]} maxBarSize={28} />
          <Bar dataKey="profit" fill="#0891B2" radius={[8, 8, 0, 0]} maxBarSize={28} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ReferralPerformanceChart({
  data,
}: {
  data: { month: string; referrals: number; commission: number }[];
}) {
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="refGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#14B8A6" stopOpacity={0.22} />
              <stop offset="95%" stopColor="#14B8A6" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#E5EAF2" vertical={false} />
          <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#64748B' }} axisLine={false} tickLine={false} />
          <YAxis
            tickFormatter={(v) => formatCompactNaira(Number(v))}
            tick={{ fontSize: 11, fill: '#64748B' }}
            axisLine={false}
            tickLine={false}
            width={58}
          />
          <Tooltip
            formatter={(val, name) => [
              name === 'commission' ? formatNaira(Number(val)) : val,
              name === 'commission' ? 'Demo Commission' : 'Active Referrals',
            ]}
            contentStyle={TOOLTIP_STYLE}
          />
          <Area
            type="monotone"
            dataKey="commission"
            stroke="#0F766E"
            strokeWidth={2.2}
            fill="url(#refGrad)"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

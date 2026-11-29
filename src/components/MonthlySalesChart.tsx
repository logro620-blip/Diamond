import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatRupiah } from '../data/initialData';

export interface MonthlyChartDatum {
  monthIndex: number;
  monthName: string;
  shortMonth: string;
  sheetCount: number;
  totalSales: number;
  totalQty: number;
}

interface MonthlySalesChartProps {
  data: MonthlyChartDatum[];
  selectedYear: number;
  metric: 'sales' | 'qty';
  grandTotalSales: number;
  grandTotalQty: number;
  totalSheetsInYear: number;
}

function formatCompactYAxis(value: number, metric: 'sales' | 'qty'): string {
  if (metric === 'qty') {
    return String(value);
  }
  if (value === 0) return '0';
  if (value >= 1_000_000) {
    const jt = value / 1_000_000;
    return `${Number.isInteger(jt) ? jt : jt.toFixed(1).replace('.', ',')}jt`;
  }
  if (value >= 1_000) {
    return `${Math.round(value / 1_000)}rb`;
  }
  return String(value);
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: MonthlyChartDatum }>;
  metric: 'sales' | 'qty';
}

const ChartTooltip: React.FC<CustomTooltipProps> = ({ active, payload, metric }) => {
  if (!active || !payload || payload.length === 0) return null;
  const datum = payload[0].payload;

  return (
    <div className="bg-white border border-slate-200 rounded-lg shadow-sm px-3.5 py-2.5 text-xs space-y-1">
      <div className="font-semibold text-slate-900">
        {datum.monthName}{' '}
        <span className="font-normal text-slate-400">
          · {datum.sheetCount} lembar
        </span>
      </div>
      <div
        className={`font-mono tabular-nums font-semibold ${
          metric === 'sales' ? 'text-blue-700' : 'text-red-600'
        }`}
      >
        {metric === 'sales'
          ? `Rp ${formatRupiah(datum.totalSales)}`
          : `${datum.totalQty} unit`}
      </div>
      <div className="font-mono tabular-nums text-slate-500 text-[11px]">
        {metric === 'sales'
          ? `${datum.totalQty} unit terjual`
          : `Nilai: Rp ${formatRupiah(datum.totalSales)}`}
      </div>
    </div>
  );
};

export const MonthlySalesChart: React.FC<MonthlySalesChartProps> = ({
  data,
  selectedYear,
  metric,
  grandTotalSales,
  grandTotalQty,
  totalSheetsInYear,
}) => {
  const dataKey = metric === 'sales' ? 'totalSales' : 'totalQty';

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold text-slate-900">
            Tren Total Penjualan Bulanan ({selectedYear})
          </h4>
          <p className="text-xs text-slate-500 mt-0.5">
            {metric === 'sales'
              ? 'Total nilai penjualan seluruh kode item per bulan (Rp)'
              : 'Total jumlah satuan seluruh kode item per bulan (unit)'}
          </p>
        </div>
        <div className="text-sm font-mono font-semibold text-slate-900 tabular-nums">
          {metric === 'sales'
            ? `Total: Rp ${formatRupiah(grandTotalSales)}`
            : `Total: ${grandTotalQty} unit`}
        </div>
      </div>

      {totalSheetsInYear === 0 ? (
        <div className="h-[260px] flex items-center justify-center border border-dashed border-slate-200 rounded-lg text-sm text-slate-500">
          Belum ada data lembar tercatat untuk tahun {selectedYear}.
        </div>
      ) : (
        <div className="h-[260px] w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="#E2E8F0"
              />
              <XAxis
                dataKey="shortMonth"
                tickLine={false}
                axisLine={{ stroke: '#E2E8F0' }}
                tick={{ fill: '#64748B', fontSize: 12 }}
                dy={6}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={56}
                tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}
                tickFormatter={(val: number) => formatCompactYAxis(val, metric)}
              />
              <Tooltip
                cursor={{ fill: '#F1F5F9' }}
                content={<ChartTooltip metric={metric} />}
              />
              <Bar
                dataKey={dataKey}
                fill={metric === 'sales' ? '#1D4ED8' : '#DC2626'}
                radius={[4, 4, 0, 0]}
                maxBarSize={42}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
};

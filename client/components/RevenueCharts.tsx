import {
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";

/**
 * Revenue charts, split into their own chunk.
 * recharts + d3 is ~400KB — loaded only when an admin opens this page.
 */
export default function RevenueCharts({
  dailyBreakdown,
  byNetwork,
  formatCurrency,
}: {
  dailyBreakdown: any[];
  byNetwork: any[];
  formatCurrency: (value: number) => string;
}) {
  return (
    <>
      {/* Daily Revenue Chart */}
      <div className="bg-white rounded-xl border border-neutral-200/60 shadow-sm p-6 mb-6">
        <h2 className="text-lg font-semibold text-neutral-900 mb-4">Daily Revenue Breakdown</h2>
        <div>
        {dailyBreakdown.length > 0 ? (
          <ResponsiveContainer width="100%" height={400}>
            <LineChart data={dailyBreakdown}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis
                dataKey="date"
                tickFormatter={(value) => {
                  const date = new Date(value);
                  return date.toLocaleDateString("en-GB", {
                    month: "short",
                    day: "numeric",
                  });
                }}
              />
              <YAxis
                tickFormatter={(value) => `GHS ${value}`}
                width={80}
                allowDecimals={true}
              />
              <Tooltip
                formatter={(value: number) => formatCurrency(value)}
                labelFormatter={(label) => {
                  const date = new Date(label);
                  return date.toLocaleDateString("en-GB", {
                    year: "numeric",
                    month: "long",
                    day: "numeric",
                  });
                }}
              />
              <Legend />
              <Line
                type="monotone"
                dataKey="revenue"
                stroke="#10b981"
                strokeWidth={2}
                name="Revenue"
              />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="text-center py-12 text-neutral-500">
            No revenue data for the selected date range
          </div>
        )}
        </div>
      </div>

      {/* Revenue by Network */}
      <div className="bg-white rounded-xl border border-neutral-200/60 shadow-sm p-6 mb-6">
        <h2 className="text-lg font-semibold text-neutral-900 mb-4">Revenue by Network</h2>
        <div>
        {byNetwork.length > 0 ? (
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={byNetwork}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="network" />
              <YAxis
                tickFormatter={(value) => `GHS ${value}`}
                width={80}
                allowDecimals={true}
              />
              <Tooltip
                formatter={(value: number) => formatCurrency(value)}
              />
              <Legend />
              <Bar dataKey="revenue" fill="#10b981" name="Revenue" />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <div className="text-center py-12 text-neutral-500">
            No network revenue data for the selected date range
          </div>
        )}
        </div>
      </div>
    </>
  );
}

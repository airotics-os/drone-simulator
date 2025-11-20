"use client";

import { useState } from "react";
import { 
  TrendingUp, 
  TrendingDown,
  BarChart3,
  PieChart,
  Calendar,
  Download,
  RefreshCw,
  CheckCircle,
  XCircle,
  Clock,
  Plane,
  Package
} from "lucide-react";

export default function ReportsPage() {
  const [timeRange, setTimeRange] = useState("7d");
  const [reportType, setReportType] = useState("overview");

  // Mock analytics data
  const analytics = {
    totalDeliveries: 1247,
    successfulDeliveries: 1228,
    failedDeliveries: 19,
    averageDeliveryTime: 18.5,
    totalFlightHours: 2456,
    activeFleet: 25,
    totalDistance: 15678,
    successRate: 98.5,
  };

  const deliveryTrends = [
    { date: "Nov 14", deliveries: 45, success: 44, failed: 1 },
    { date: "Nov 15", deliveries: 52, success: 51, failed: 1 },
    { date: "Nov 16", deliveries: 48, success: 47, failed: 1 },
    { date: "Nov 17", deliveries: 61, success: 59, failed: 2 },
    { date: "Nov 18", deliveries: 58, success: 57, failed: 1 },
    { date: "Nov 19", deliveries: 55, success: 54, failed: 1 },
    { date: "Nov 20", deliveries: 47, success: 46, failed: 1 },
  ];

  const topPerformers = [
    { droneId: "Alpha-01", deliveries: 124, successRate: 99.2, flightHours: 245 },
    { droneId: "Beta-03", deliveries: 158, successRate: 99.4, flightHours: 312 },
    { droneId: "Gamma-05", deliveries: 98, successRate: 98.0, flightHours: 189 },
    { droneId: "Delta-02", deliveries: 142, successRate: 97.9, flightHours: 278 },
  ];

  const deliveryByZone = [
    { zone: "Zone A", deliveries: 342, percentage: 27.4 },
    { zone: "Zone B", deliveries: 298, percentage: 23.9 },
    { zone: "Zone C", deliveries: 256, percentage: 20.5 },
    { zone: "Zone D", deliveries: 214, percentage: 17.2 },
    { zone: "Zone E", deliveries: 137, percentage: 11.0 },
  ];

  const performanceMetrics = [
    { 
      metric: "On-Time Delivery", 
      value: "96.8%", 
      change: "+2.4%", 
      trend: "up",
      description: "Deliveries completed within ETA"
    },
    { 
      metric: "Average Response Time", 
      value: "3.2 min", 
      change: "-0.8 min", 
      trend: "up",
      description: "Time from order to drone dispatch"
    },
    { 
      metric: "Fleet Utilization", 
      value: "78.5%", 
      change: "+5.2%", 
      trend: "up",
      description: "Active fleet usage rate"
    },
    { 
      metric: "Battery Efficiency", 
      value: "92.3%", 
      change: "+1.1%", 
      trend: "up",
      description: "Average battery usage optimization"
    },
  ];

  const maxDeliveries = Math.max(...deliveryTrends.map(d => d.deliveries));

  return (
    <div className="min-h-screen bg-linear-to-br from-slate-900 via-slate-800 to-slate-900 p-6">
      {/* Header */}
      <div className="mb-8 flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-4xl font-bold text-white mb-2">Analytics & Reports</h1>
          <p className="text-slate-400">Performance insights and delivery analytics</p>
        </div>
        <div className="flex gap-3">
          <button className="bg-slate-700 hover:bg-slate-600 text-white font-semibold px-4 py-2 rounded-lg flex items-center gap-2 transition-all">
            <RefreshCw className="w-4 h-4" />
            Refresh
          </button>
          <button className="bg-cyan-500 hover:bg-cyan-600 text-white font-semibold px-4 py-2 rounded-lg flex items-center gap-2 transition-all">
            <Download className="w-4 h-4" />
            Export
          </button>
        </div>
      </div>

      {/* Time Range Selector */}
      <div className="mb-6 flex gap-2">
        {["24h", "7d", "30d", "90d"].map((range) => (
          <button
            key={range}
            onClick={() => setTimeRange(range)}
            className={`px-4 py-2 rounded-lg font-medium transition-all ${
              timeRange === range
                ? "bg-cyan-500 text-white shadow-lg shadow-cyan-500/50"
                : "bg-slate-800 text-slate-400 hover:bg-slate-700"
            }`}
          >
            {range === "24h" ? "24 Hours" : range === "7d" ? "7 Days" : range === "30d" ? "30 Days" : "90 Days"}
          </button>
        ))}
      </div>

      {/* Key Metrics Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
        <div className="bg-linear-to-br from-slate-800 to-slate-700 rounded-xl p-6 border border-cyan-500/20 shadow-xl">
          <div className="flex items-center justify-between mb-4">
            <div className="bg-cyan-500/20 p-3 rounded-lg">
              <Package className="w-6 h-6 text-cyan-400" />
            </div>
            <TrendingUp className="w-5 h-5 text-green-400" />
          </div>
          <div className="text-3xl font-bold text-white mb-1">{analytics.totalDeliveries}</div>
          <div className="text-sm text-slate-400">Total Deliveries</div>
          <div className="mt-3 text-xs text-green-400">+12% from last period</div>
        </div>

        <div className="bg-linear-to-br from-slate-800 to-slate-700 rounded-xl p-6 border border-green-500/20 shadow-xl">
          <div className="flex items-center justify-between mb-4">
            <div className="bg-green-500/20 p-3 rounded-lg">
              <CheckCircle className="w-6 h-6 text-green-400" />
            </div>
            <TrendingUp className="w-5 h-5 text-green-400" />
          </div>
          <div className="text-3xl font-bold text-white mb-1">{analytics.successRate}%</div>
          <div className="text-sm text-slate-400">Success Rate</div>
          <div className="mt-3 text-xs text-green-400">+1.2% improvement</div>
        </div>

        <div className="bg-linear-to-br from-slate-800 to-slate-700 rounded-xl p-6 border border-purple-500/20 shadow-xl">
          <div className="flex items-center justify-between mb-4">
            <div className="bg-purple-500/20 p-3 rounded-lg">
              <Clock className="w-6 h-6 text-purple-400" />
            </div>
            <TrendingDown className="w-5 h-5 text-green-400" />
          </div>
          <div className="text-3xl font-bold text-white mb-1">{analytics.averageDeliveryTime}m</div>
          <div className="text-sm text-slate-400">Avg Delivery Time</div>
          <div className="mt-3 text-xs text-green-400">2.1m faster</div>
        </div>

        <div className="bg-linear-to-br from-slate-800 to-slate-700 rounded-xl p-6 border border-amber-500/20 shadow-xl">
          <div className="flex items-center justify-between mb-4">
            <div className="bg-amber-500/20 p-3 rounded-lg">
              <Plane className="w-6 h-6 text-amber-400" />
            </div>
            <TrendingUp className="w-5 h-5 text-green-400" />
          </div>
          <div className="text-3xl font-bold text-white mb-1">{analytics.totalFlightHours}</div>
          <div className="text-sm text-slate-400">Total Flight Hours</div>
          <div className="mt-3 text-xs text-green-400">+156h this period</div>
        </div>
      </div>

      {/* Main Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
        {/* Delivery Trends Chart */}
        <div className="lg:col-span-2 bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700 shadow-xl">
          <div className="p-6 border-b border-slate-700">
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-cyan-400" />
              Delivery Trends
            </h2>
          </div>
          <div className="p-6">
            <div className="h-64 flex items-end justify-between gap-2">
              {deliveryTrends.map((day, idx) => (
                <div key={idx} className="flex-1 flex flex-col items-center gap-2">
                  <div className="w-full flex flex-col gap-1">
                    {/* Success bar */}
                    <div 
                      className="w-full bg-linear-to-t from-green-600 to-green-400 rounded-t-lg transition-all hover:opacity-80 cursor-pointer relative group"
                      style={{ height: `${(day.success / maxDeliveries) * 200}px` }}
                    >
                      <div className="absolute -top-6 left-1/2 -translate-x-1/2 bg-slate-900 px-2 py-1 rounded text-xs text-white opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap">
                        {day.success} success
                      </div>
                    </div>
                    {/* Failed bar */}
                    {day.failed > 0 && (
                      <div 
                        className="w-full bg-red-500 transition-all hover:opacity-80 cursor-pointer"
                        style={{ height: `${(day.failed / maxDeliveries) * 200}px` }}
                      />
                    )}
                  </div>
                  <div className="text-xs text-slate-400 mt-2">{day.date}</div>
                  <div className="text-sm font-bold text-white">{day.deliveries}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Delivery by Zone */}
        <div className="bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700 shadow-xl">
          <div className="p-6 border-b border-slate-700">
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <PieChart className="w-5 h-5 text-amber-400" />
              By Zone
            </h2>
          </div>
          <div className="p-6">
            <div className="space-y-3">
              {deliveryByZone.map((zone, idx) => (
                <div key={idx}>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-sm text-white font-semibold">{zone.zone}</span>
                    <span className="text-sm text-slate-400">{zone.deliveries}</span>
                  </div>
                  <div className="h-3 bg-slate-900 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        idx === 0 ? "bg-cyan-500" :
                        idx === 1 ? "bg-blue-500" :
                        idx === 2 ? "bg-purple-500" :
                        idx === 3 ? "bg-amber-500" :
                        "bg-green-500"
                      }`}
                      style={{ width: `${zone.percentage}%` }}
                    />
                  </div>
                  <div className="text-xs text-slate-500 mt-1">{zone.percentage}%</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Performance Metrics */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8">
        <div className="bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700 shadow-xl">
          <div className="p-6 border-b border-slate-700">
            <h2 className="text-xl font-bold text-white">Performance Metrics</h2>
          </div>
          <div className="p-6">
            <div className="space-y-4">
              {performanceMetrics.map((metric, idx) => (
                <div key={idx} className="bg-slate-900/50 rounded-lg p-4">
                  <div className="flex items-center justify-between mb-2">
                    <div className="text-sm font-semibold text-white">{metric.metric}</div>
                    <div className="flex items-center gap-2">
                      <span className="text-xl font-bold text-cyan-400">{metric.value}</span>
                      <div className={`flex items-center gap-1 text-xs font-semibold ${
                        metric.trend === "up" ? "text-green-400" : "text-red-400"
                      }`}>
                        {metric.trend === "up" ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                        {metric.change}
                      </div>
                    </div>
                  </div>
                  <div className="text-xs text-slate-400">{metric.description}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Top Performers */}
        <div className="bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700 shadow-xl">
          <div className="p-6 border-b border-slate-700">
            <h2 className="text-xl font-bold text-white">Top Performers</h2>
          </div>
          <div className="p-6">
            <div className="space-y-3">
              {topPerformers.map((drone, idx) => (
                <div key={idx} className="bg-slate-900/50 rounded-lg p-4 border border-slate-700">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-3">
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold text-white ${
                        idx === 0 ? "bg-yellow-500" :
                        idx === 1 ? "bg-slate-400" :
                        idx === 2 ? "bg-amber-600" :
                        "bg-slate-600"
                      }`}>
                        #{idx + 1}
                      </div>
                      <div>
                        <div className="text-sm font-bold text-white">{drone.droneId}</div>
                        <div className="text-xs text-slate-400">{drone.deliveries} deliveries</div>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-lg font-bold text-green-400">{drone.successRate}%</div>
                      <div className="text-xs text-slate-400">Success</div>
                    </div>
                  </div>
                  <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-linear-to-r from-green-500 to-emerald-400"
                      style={{ width: `${drone.successRate}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Additional Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700 p-6">
          <div className="flex items-center gap-3 mb-4">
            <CheckCircle className="w-6 h-6 text-green-400" />
            <h3 className="text-lg font-bold text-white">Successful</h3>
          </div>
          <div className="text-3xl font-bold text-green-400 mb-2">{analytics.successfulDeliveries}</div>
          <div className="text-sm text-slate-400">Completed deliveries</div>
        </div>

        <div className="bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700 p-6">
          <div className="flex items-center gap-3 mb-4">
            <XCircle className="w-6 h-6 text-red-400" />
            <h3 className="text-lg font-bold text-white">Failed</h3>
          </div>
          <div className="text-3xl font-bold text-red-400 mb-2">{analytics.failedDeliveries}</div>
          <div className="text-sm text-slate-400">Failed attempts</div>
        </div>

        <div className="bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700 p-6">
          <div className="flex items-center gap-3 mb-4">
            <Calendar className="w-6 h-6 text-purple-400" />
            <h3 className="text-lg font-bold text-white">Distance</h3>
          </div>
          <div className="text-3xl font-bold text-purple-400 mb-2">{analytics.totalDistance.toLocaleString()}km</div>
          <div className="text-sm text-slate-400">Total distance covered</div>
        </div>
      </div>
    </div>
  );
}

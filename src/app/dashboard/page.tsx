"use client";

import { useState } from "react";
import { 
  Activity, 
  Package, 
  Plane, 
  AlertTriangle, 
  TrendingUp, 
  Clock,
  Battery,
  MapPin
} from "lucide-react";

export default function DashboardPage() {
  const [timeRange, setTimeRange] = useState("24h");

  // Mock data - replace with real data from your backend
  const stats = {
    activeDrones: 12,
    totalDrones: 25,
    activeDeliveries: 8,
    completedToday: 47,
    successRate: 98.5,
    avgDeliveryTime: 18.5,
    alerts: 2,
  };

  const recentDeliveries = [
    { id: "DEL-1234", drone: "Drone Alpha-01", status: "In Transit", progress: 75, eta: "8 min", destination: "Warehouse B" },
    { id: "DEL-1235", drone: "Drone Beta-03", status: "Delivered", progress: 100, eta: "-", destination: "Store 42" },
    { id: "DEL-1236", drone: "Drone Gamma-05", status: "In Transit", progress: 45, eta: "12 min", destination: "Distribution Center" },
    { id: "DEL-1237", drone: "Drone Delta-02", status: "Returning", progress: 90, eta: "3 min", destination: "Home Base" },
  ];

  const droneStatus = [
    { id: "Alpha-01", battery: 85, altitude: 120, speed: 45, status: "Active", mission: "DEL-1234" },
    { id: "Beta-03", battery: 92, altitude: 0, speed: 0, status: "Charging", mission: "-" },
    { id: "Gamma-05", battery: 67, altitude: 95, speed: 42, status: "Active", mission: "DEL-1236" },
    { id: "Delta-02", battery: 54, altitude: 80, speed: 38, status: "Returning", mission: "DEL-1237" },
  ];

  const alerts = [
    { type: "warning", message: "Drone Delta-07 battery below 20%", time: "5 min ago" },
    { type: "info", message: "Weather alert: High winds expected in Zone 3", time: "15 min ago" },
  ];

  return (
    <div className="min-h-screen bg-linear-to-br from-slate-900 via-slate-800 to-slate-900 p-6">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-4xl font-bold text-white mb-2">Command Center</h1>
        <p className="text-slate-400">Real-time drone delivery management system</p>
      </div>

      {/* Time Range Selector */}
      <div className="mb-6 flex gap-2">
        {["1h", "24h", "7d", "30d"].map((range) => (
          <button
            key={range}
            onClick={() => setTimeRange(range)}
            className={`px-4 py-2 rounded-lg font-medium transition-all ${
              timeRange === range
                ? "bg-cyan-500 text-white shadow-lg shadow-cyan-500/50"
                : "bg-slate-800 text-slate-400 hover:bg-slate-700"
            }`}
          >
            {range}
          </button>
        ))}
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
        {/* Active Drones */}
        <div className="bg-linear-to-br from-slate-800 to-slate-700 rounded-xl p-6 border border-cyan-500/20 shadow-xl">
          <div className="flex items-center justify-between mb-4">
            <div className="bg-cyan-500/20 p-3 rounded-lg">
              <Plane className="w-6 h-6 text-cyan-400" />
            </div>
            <span className="text-xs text-slate-400 uppercase tracking-wider">Fleet</span>
          </div>
          <div className="text-3xl font-bold text-white mb-1">
            {stats.activeDrones}/{stats.totalDrones}
          </div>
          <div className="text-sm text-slate-400">Active Drones</div>
          <div className="mt-3 h-2 bg-slate-900 rounded-full overflow-hidden">
            <div 
              className="h-full bg-linear-to-r from-cyan-500 to-blue-500"
              style={{ width: `${(stats.activeDrones / stats.totalDrones) * 100}%` }}
            />
          </div>
        </div>

        {/* Active Deliveries */}
        <div className="bg-linear-to-br from-slate-800 to-slate-700 rounded-xl p-6 border border-amber-500/20 shadow-xl">
          <div className="flex items-center justify-between mb-4">
            <div className="bg-amber-500/20 p-3 rounded-lg">
              <Package className="w-6 h-6 text-amber-400" />
            </div>
            <span className="text-xs text-slate-400 uppercase tracking-wider">Deliveries</span>
          </div>
          <div className="text-3xl font-bold text-white mb-1">{stats.activeDeliveries}</div>
          <div className="text-sm text-slate-400">In Transit</div>
          <div className="mt-3 text-xs text-green-400 flex items-center gap-1">
            <TrendingUp className="w-3 h-3" />
            +{stats.completedToday} completed today
          </div>
        </div>

        {/* Success Rate */}
        <div className="bg-linear-to-br from-slate-800 to-slate-700 rounded-xl p-6 border border-green-500/20 shadow-xl">
          <div className="flex items-center justify-between mb-4">
            <div className="bg-green-500/20 p-3 rounded-lg">
              <Activity className="w-6 h-6 text-green-400" />
            </div>
            <span className="text-xs text-slate-400 uppercase tracking-wider">Performance</span>
          </div>
          <div className="text-3xl font-bold text-white mb-1">{stats.successRate}%</div>
          <div className="text-sm text-slate-400">Success Rate</div>
          <div className="mt-3 text-xs text-green-400">Excellent performance</div>
        </div>

        {/* Avg Delivery Time */}
        <div className="bg-linear-to-br from-slate-800 to-slate-700 rounded-xl p-6 border border-purple-500/20 shadow-xl">
          <div className="flex items-center justify-between mb-4">
            <div className="bg-purple-500/20 p-3 rounded-lg">
              <Clock className="w-6 h-6 text-purple-400" />
            </div>
            <span className="text-xs text-slate-400 uppercase tracking-wider">Efficiency</span>
          </div>
          <div className="text-3xl font-bold text-white mb-1">{stats.avgDeliveryTime}m</div>
          <div className="text-sm text-slate-400">Avg Delivery Time</div>
          <div className="mt-3 text-xs text-purple-400">2m faster than yesterday</div>
        </div>
      </div>

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Recent Deliveries */}
        <div className="lg:col-span-2 bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700 shadow-xl">
          <div className="p-6 border-b border-slate-700">
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <Package className="w-5 h-5 text-amber-400" />
              Active Deliveries
            </h2>
          </div>
          <div className="p-6">
            <div className="space-y-4">
              {recentDeliveries.map((delivery) => (
                <div 
                  key={delivery.id}
                  className="bg-slate-900/50 rounded-lg p-4 border border-slate-700 hover:border-cyan-500/50 transition-all"
                >
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <div className="text-white font-semibold">{delivery.id}</div>
                      <div className="text-sm text-slate-400">{delivery.drone}</div>
                    </div>
                    <div className="text-right">
                      <div className={`text-sm font-semibold ${
                        delivery.status === "Delivered" ? "text-green-400" :
                        delivery.status === "In Transit" ? "text-cyan-400" :
                        "text-amber-400"
                      }`}>
                        {delivery.status}
                      </div>
                      {delivery.eta !== "-" && (
                        <div className="text-xs text-slate-400">ETA: {delivery.eta}</div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 mb-2">
                    <MapPin className="w-3 h-3 text-slate-500" />
                    <span className="text-sm text-slate-400">{delivery.destination}</span>
                  </div>
                  <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                    <div 
                      className={`h-full transition-all ${
                        delivery.status === "Delivered" ? "bg-green-500" :
                        delivery.status === "In Transit" ? "bg-cyan-500" :
                        "bg-amber-500"
                      }`}
                      style={{ width: `${delivery.progress}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Drone Status & Alerts */}
        <div className="space-y-6">
          {/* Alerts */}
          <div className="bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700 shadow-xl">
            <div className="p-6 border-b border-slate-700">
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-400" />
                Alerts ({stats.alerts})
              </h2>
            </div>
            <div className="p-6">
              <div className="space-y-3">
                {alerts.map((alert, idx) => (
                  <div 
                    key={idx}
                    className={`p-4 rounded-lg border ${
                      alert.type === "warning" 
                        ? "bg-amber-500/10 border-amber-500/30" 
                        : "bg-blue-500/10 border-blue-500/30"
                    }`}
                  >
                    <div className="text-sm text-white mb-1">{alert.message}</div>
                    <div className="text-xs text-slate-400">{alert.time}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Quick Drone Status */}
          <div className="bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700 shadow-xl">
            <div className="p-6 border-b border-slate-700">
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                <Battery className="w-5 h-5 text-green-400" />
                Drone Status
              </h2>
            </div>
            <div className="p-6">
              <div className="space-y-3">
                {droneStatus.slice(0, 3).map((drone) => (
                  <div 
                    key={drone.id}
                    className="bg-slate-900/50 rounded-lg p-3 border border-slate-700"
                  >
                    <div className="flex items-center justify-between mb-2">
                      <div className="text-sm font-semibold text-white">{drone.id}</div>
                      <div className={`text-xs px-2 py-1 rounded ${
                        drone.status === "Active" ? "bg-green-500/20 text-green-400" :
                        drone.status === "Charging" ? "bg-blue-500/20 text-blue-400" :
                        "bg-amber-500/20 text-amber-400"
                      }`}>
                        {drone.status}
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div>
                        <div className="text-slate-500">BAT</div>
                        <div className="text-white font-semibold">{drone.battery}%</div>
                      </div>
                      <div>
                        <div className="text-slate-500">ALT</div>
                        <div className="text-white font-semibold">{drone.altitude}m</div>
                      </div>
                      <div>
                        <div className="text-slate-500">SPD</div>
                        <div className="text-white font-semibold">{drone.speed}km/h</div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

"use client";

import { useState } from "react";
import {
  Plane,
  Battery,
  Wrench,
  MapPin,
  Activity,
  Calendar,
  AlertCircle,
  CheckCircle,
  Clock,
  Search,
  Filter,
} from "lucide-react";

export default function FleetPage() {
  const [selectedDrone, setSelectedDrone] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");

  // Mock drone data
  const drones = [
    {
      id: "Alpha-01",
      model: "DJI Matrice 300",
      battery: 85,
      status: "Active",
      location: "Zone A-12",
      altitude: 120,
      speed: 45,
      lastMaintenance: "2024-11-15",
      nextMaintenance: "2024-12-15",
      flightTime: 245,
      totalFlights: 1247,
      mission: "DEL-1234",
      health: 95,
    },
    {
      id: "Beta-03",
      model: "DJI Matrice 300",
      battery: 92,
      status: "Charging",
      location: "Home Base",
      altitude: 0,
      speed: 0,
      lastMaintenance: "2024-11-10",
      nextMaintenance: "2024-12-10",
      flightTime: 312,
      totalFlights: 1589,
      mission: "-",
      health: 98,
    },
    {
      id: "Gamma-05",
      model: "DJI M350 RTK",
      battery: 67,
      status: "Active",
      location: "Zone C-08",
      altitude: 95,
      speed: 42,
      lastMaintenance: "2024-11-18",
      nextMaintenance: "2024-12-18",
      flightTime: 189,
      totalFlights: 892,
      mission: "DEL-1236",
      health: 92,
    },
    {
      id: "Delta-02",
      model: "DJI Matrice 300",
      battery: 54,
      status: "Returning",
      location: "Zone B-15",
      altitude: 80,
      speed: 38,
      lastMaintenance: "2024-10-28",
      nextMaintenance: "2024-11-28",
      flightTime: 278,
      totalFlights: 1423,
      mission: "DEL-1237",
      health: 88,
    },
    {
      id: "Epsilon-04",
      model: "DJI M350 RTK",
      battery: 15,
      status: "Low Battery",
      location: "Zone D-03",
      altitude: 45,
      speed: 25,
      lastMaintenance: "2024-11-12",
      nextMaintenance: "2024-12-12",
      flightTime: 156,
      totalFlights: 734,
      mission: "DEL-1240",
      health: 75,
    },
    {
      id: "Zeta-06",
      model: "DJI Matrice 300",
      battery: 0,
      status: "Maintenance",
      location: "Service Bay 2",
      altitude: 0,
      speed: 0,
      lastMaintenance: "2024-11-20",
      nextMaintenance: "2024-12-20",
      flightTime: 298,
      totalFlights: 1567,
      mission: "-",
      health: 65,
    },
  ];

  const filteredDrones = drones.filter((drone) => {
    const matchesStatus =
      filterStatus === "all" ||
      drone.status.toLowerCase().includes(filterStatus.toLowerCase());
    const matchesSearch =
      drone.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
      drone.model.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesStatus && matchesSearch;
  });

  const getStatusColor = (status: string) => {
    switch (status.toLowerCase()) {
      case "active":
        return "bg-green-500/20 text-green-500 border-green-500/30";
      case "charging":
        return "bg-blue-500/20 text-blue-500 border-blue-500/30";
      case "returning":
        return "bg-orange-500/20 text-orange-500 border-orange-500/30";
      case "low battery":
        return "bg-destructive/20 text-destructive border-destructive/30";
      case "maintenance":
        return "bg-purple-500/20 text-purple-500 border-purple-500/30";
      default:
        return "bg-muted/20 text-muted-foreground border-muted/30";
    }
  };

  const getBatteryColor = (battery: number) => {
    if (battery > 60) return "text-green-500";
    if (battery > 30) return "text-orange-500";
    return "text-destructive";
  };

  const getHealthColor = (health: number) => {
    if (health >= 90) return "text-green-500";
    if (health >= 70) return "text-orange-500";
    return "text-destructive";
  };

  const selected = drones.find((d) => d.id === selectedDrone);

  return (
    <div className="min-h-screen bg-background p-6 space-y-8">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-4xl font-bold text-foreground mb-2">
          Fleet Management
        </h1>
        <p className="text-muted-foreground">
          Monitor and manage your drone fleet
        </p>
      </div>

      {/* Stats Summary */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <div className="bg-card rounded-lg p-4 border border-border shadow-sm">
          <div className="text-2xl font-bold text-foreground">
            {drones.length}
          </div>
          <div className="text-sm text-muted-foreground">Total Drones</div>
        </div>
        <div className="bg-card rounded-lg p-4 border border-green-500/30 shadow-sm">
          <div className="text-2xl font-bold text-green-500">
            {drones.filter((d) => d.status === "Active").length}
          </div>
          <div className="text-sm text-muted-foreground">Active</div>
        </div>
        <div className="bg-card rounded-lg p-4 border border-blue-500/30 shadow-sm">
          <div className="text-2xl font-bold text-blue-500">
            {drones.filter((d) => d.status === "Charging").length}
          </div>
          <div className="text-sm text-muted-foreground">Charging</div>
        </div>
        <div className="bg-card rounded-lg p-4 border border-destructive/30 shadow-sm">
          <div className="text-2xl font-bold text-destructive">
            {
              drones.filter(
                (d) => d.status === "Maintenance" || d.status === "Low Battery",
              ).length
            }
          </div>
          <div className="text-sm text-muted-foreground">Needs Attention</div>
        </div>
      </div>

      {/* Search and Filter */}
      <div className="mb-6 flex flex-col sm:flex-row gap-4">
        <div className="flex-1 relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
          <input
            type="text"
            placeholder="Search drones..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-card border border-border rounded-lg pl-10 pr-4 py-3 text-foreground placeholder-muted-foreground focus:outline-none focus:border-primary"
          />
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setFilterStatus("all")}
            className={`px-4 py-3 rounded-lg font-medium transition-all flex items-center gap-2 ${
              filterStatus === "all"
                ? "bg-primary text-primary-foreground"
                : "bg-card text-muted-foreground hover:bg-accent"
            }`}
          >
            <Filter className="w-4 h-4" />
            All
          </button>
          <button
            onClick={() => setFilterStatus("active")}
            className={`px-4 py-3 rounded-lg font-medium transition-all ${
              filterStatus === "active"
                ? "bg-green-500 text-white"
                : "bg-card text-muted-foreground hover:bg-accent"
            }`}
          >
            Active
          </button>
          <button
            onClick={() => setFilterStatus("maintenance")}
            className={`px-4 py-3 rounded-lg font-medium transition-all ${
              filterStatus === "maintenance"
                ? "bg-purple-500 text-white"
                : "bg-card text-muted-foreground hover:bg-accent"
            }`}
          >
            Service
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Drone List */}
        <div className="lg:col-span-2 space-y-4">
          {filteredDrones.map((drone) => (
            <div
              key={drone.id}
              onClick={() => setSelectedDrone(drone.id)}
              className={`bg-card rounded-xl border cursor-pointer transition-all ${
                selectedDrone === drone.id
                  ? "border-primary shadow-lg shadow-primary/20"
                  : "border-border hover:border-primary/50"
              }`}
            >
              <div className="p-6">
                <div className="flex items-start justify-between mb-4">
                  <div className="flex items-center gap-4">
                    <div className="bg-primary/10 p-3 rounded-lg">
                      <Plane className="w-6 h-6 text-primary" />
                    </div>
                    <div>
                      <h3 className="text-xl font-bold text-foreground">
                        {drone.id}
                      </h3>
                      <p className="text-sm text-muted-foreground">
                        {drone.model}
                      </p>
                    </div>
                  </div>
                  <div
                    className={`px-3 py-1 rounded-lg text-sm font-semibold border ${getStatusColor(drone.status)}`}
                  >
                    {drone.status}
                  </div>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <Battery
                        className={`w-4 h-4 ${getBatteryColor(drone.battery)}`}
                      />
                      <span className="text-xs text-muted-foreground">
                        Battery
                      </span>
                    </div>
                    <div
                      className={`text-lg font-bold ${getBatteryColor(drone.battery)}`}
                    >
                      {drone.battery}%
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <MapPin className="w-4 h-4 text-muted-foreground" />
                      <span className="text-xs text-muted-foreground">
                        Location
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-foreground truncate">
                      {drone.location}
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <Activity
                        className={`w-4 h-4 ${getHealthColor(drone.health)}`}
                      />
                      <span className="text-xs text-muted-foreground">
                        Health
                      </span>
                    </div>
                    <div
                      className={`text-lg font-bold ${getHealthColor(drone.health)}`}
                    >
                      {drone.health}%
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <Clock className="w-4 h-4 text-muted-foreground" />
                      <span className="text-xs text-muted-foreground">
                        Flight Time
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-foreground">
                      {drone.flightTime}h
                    </div>
                  </div>
                </div>

                {drone.status === "Active" && (
                  <div className="bg-primary/10 border border-primary/30 rounded-lg p-3">
                    <div className="text-xs text-muted-foreground mb-1">
                      Current Mission
                    </div>
                    <div className="text-sm font-semibold text-primary">
                      {drone.mission}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Drone Details Panel */}
        <div className="lg:col-span-1">
          {selected ? (
            <div className="bg-card rounded-xl border border-border sticky top-6 shadow-sm">
              <div className="p-6 border-b border-border">
                <h2 className="text-xl font-bold text-foreground">
                  {selected.id}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {selected.model}
                </p>
              </div>

              <div className="p-6 space-y-6">
                {/* Status Overview */}
                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground mb-3">
                    Status Overview
                  </h3>
                  <div className="space-y-3">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        Battery Level
                      </span>
                      <span
                        className={`font-semibold ${getBatteryColor(selected.battery)}`}
                      >
                        {selected.battery}%
                      </span>
                    </div>
                    <div className="h-2 bg-secondary rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          selected.battery > 60
                            ? "bg-green-500"
                            : selected.battery > 30
                              ? "bg-orange-500"
                              : "bg-destructive"
                        }`}
                        style={{ width: `${selected.battery}%` }}
                      />
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        System Health
                      </span>
                      <span
                        className={`font-semibold ${getHealthColor(selected.health)}`}
                      >
                        {selected.health}%
                      </span>
                    </div>
                    <div className="h-2 bg-secondary rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          selected.health >= 90
                            ? "bg-green-500"
                            : selected.health >= 70
                              ? "bg-orange-500"
                              : "bg-destructive"
                        }`}
                        style={{ width: `${selected.health}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Performance Metrics */}
                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground mb-3">
                    Performance
                  </h3>
                  <div className="space-y-2">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        Total Flights
                      </span>
                      <span className="text-foreground font-semibold">
                        {selected.totalFlights}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        Total Flight Time
                      </span>
                      <span className="text-foreground font-semibold">
                        {selected.flightTime}h
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        Current Altitude
                      </span>
                      <span className="text-foreground font-semibold">
                        {selected.altitude}m
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        Current Speed
                      </span>
                      <span className="text-foreground font-semibold">
                        {selected.speed} km/h
                      </span>
                    </div>
                  </div>
                </div>

                {/* Maintenance Schedule */}
                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground mb-3">
                    <Wrench className="w-4 h-4 inline mr-2" />
                    Maintenance
                  </h3>
                  <div className="space-y-3">
                    <div className="bg-muted/30 rounded-lg p-3">
                      <div className="flex items-center gap-2 mb-1">
                        <CheckCircle className="w-4 h-4 text-green-500" />
                        <span className="text-xs text-muted-foreground">
                          Last Service
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-foreground">
                        {new Date(
                          selected.lastMaintenance,
                        ).toLocaleDateString()}
                      </div>
                    </div>
                    <div className="bg-muted/30 rounded-lg p-3">
                      <div className="flex items-center gap-2 mb-1">
                        <Calendar className="w-4 h-4 text-orange-500" />
                        <span className="text-xs text-muted-foreground">
                          Next Service
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-foreground">
                        {new Date(
                          selected.nextMaintenance,
                        ).toLocaleDateString()}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="space-y-2">
                  <button className="w-full bg-primary hover:bg-primary/90 text-primary-foreground font-semibold py-3 rounded-lg transition-all">
                    View on Map
                  </button>
                  <button className="w-full bg-muted hover:bg-muted/80 text-foreground font-semibold py-3 rounded-lg transition-all">
                    Schedule Maintenance
                  </button>
                  {selected.status === "Low Battery" && (
                    <button className="w-full bg-destructive hover:bg-destructive/90 text-destructive-foreground font-semibold py-3 rounded-lg transition-all flex items-center justify-center gap-2">
                      <AlertCircle className="w-4 h-4" />
                      Emergency Recall
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-card rounded-xl border border-border p-12 text-center shadow-sm">
              <Plane className="w-16 h-16 text-muted-foreground/50 mx-auto mb-4" />
              <p className="text-muted-foreground">
                Select a drone to view details
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

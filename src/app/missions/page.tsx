"use client";

import { useState } from "react";
import {
  Package,
  MapPin,
  Plus,
  Calendar,
  Clock,
  CheckCircle,
  XCircle,
  AlertCircle,
  TrendingUp,
  Search,
  Filter,
  User,
  Route,
} from "lucide-react";

type MissionPriority = "HIGH" | "MEDIUM" | "LOW";
type MissionStatus = "ACTIVE" | "COMPLETED" | "QUEUED" | "FAILED" | "CANCELLED";

interface Mission {
  id: string;
  droneId: string;
  priority: MissionPriority;
  status: MissionStatus;
  pickupLocation: string;
  deliveryLocation: string;
  customer: string;
  packageWeight: number;
  distance: number;
  eta: string;
  progress: number;
  createdAt: string;
  completedAt?: string;
  waypoints: number;
}

export default function MissionsPage() {
  const [selectedMission, setSelectedMission] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [showCreateModal, setShowCreateModal] = useState(false);

  // Mock mission data
  const missions: Mission[] = [
    {
      id: "DEL-1234",
      droneId: "Alpha-01",
      priority: "HIGH",
      status: "ACTIVE",
      pickupLocation: "Warehouse A",
      deliveryLocation: "Customer Hub 12",
      customer: "John Smith",
      packageWeight: 2.5,
      distance: 8.5,
      eta: "8 min",
      progress: 75,
      createdAt: "2024-11-20T10:30:00",
      waypoints: 4,
    },
    {
      id: "DEL-1235",
      droneId: "Beta-03",
      priority: "MEDIUM",
      status: "COMPLETED",
      pickupLocation: "Distribution Center",
      deliveryLocation: "Store 42",
      customer: "Sarah Johnson",
      packageWeight: 1.8,
      distance: 5.2,
      eta: "-",
      progress: 100,
      createdAt: "2024-11-20T09:15:00",
      completedAt: "2024-11-20T09:45:00",
      waypoints: 3,
    },
    {
      id: "DEL-1236",
      droneId: "Gamma-05",
      priority: "HIGH",
      status: "ACTIVE",
      pickupLocation: "Warehouse B",
      deliveryLocation: "Medical Center",
      customer: "Dr. Martinez",
      packageWeight: 0.5,
      distance: 12.3,
      eta: "12 min",
      progress: 45,
      createdAt: "2024-11-20T10:45:00",
      waypoints: 5,
    },
    {
      id: "DEL-1237",
      droneId: "Delta-02",
      priority: "LOW",
      status: "QUEUED",
      pickupLocation: "Warehouse A",
      deliveryLocation: "Retail Store 8",
      customer: "Mike Wilson",
      packageWeight: 3.2,
      distance: 6.8,
      eta: "Pending",
      progress: 0,
      createdAt: "2024-11-20T11:00:00",
      waypoints: 3,
    },
    {
      id: "DEL-1238",
      droneId: "Epsilon-04",
      priority: "MEDIUM",
      status: "FAILED",
      pickupLocation: "Distribution Center",
      deliveryLocation: "Office Complex 5",
      customer: "Tech Corp",
      packageWeight: 2.1,
      distance: 9.4,
      eta: "-",
      progress: 60,
      createdAt: "2024-11-20T08:30:00",
      completedAt: "2024-11-20T09:15:00",
      waypoints: 4,
    },
  ];

  const filteredMissions = missions.filter((mission) => {
    if (filterStatus === "all") return true;
    return mission.status.toLowerCase() === filterStatus.toLowerCase();
  });

  const getStatusColor = (status: MissionStatus) => {
    switch (status) {
      case "ACTIVE":
        return "bg-green-500/20 text-green-500 border-green-500/30";
      case "COMPLETED":
        return "bg-blue-500/20 text-blue-500 border-blue-500/30";
      case "QUEUED":
        return "bg-orange-500/20 text-orange-500 border-orange-500/30";
      case "FAILED":
        return "bg-destructive/20 text-destructive border-destructive/30";
      case "CANCELLED":
        return "bg-muted/20 text-muted-foreground border-muted/30";
    }
  };

  const getPriorityColor = (priority: MissionPriority) => {
    switch (priority) {
      case "HIGH":
        return "bg-destructive text-destructive-foreground";
      case "MEDIUM":
        return "bg-orange-500 text-white";
      case "LOW":
        return "bg-blue-500 text-white";
    }
  };

  const getStatusIcon = (status: MissionStatus) => {
    switch (status) {
      case "ACTIVE":
        return <Clock className="w-4 h-4" />;
      case "COMPLETED":
        return <CheckCircle className="w-4 h-4" />;
      case "QUEUED":
        return <AlertCircle className="w-4 h-4" />;
      case "FAILED":
        return <XCircle className="w-4 h-4" />;
      case "CANCELLED":
        return <XCircle className="w-4 h-4" />;
    }
  };

  const selected = missions.find((m) => m.id === selectedMission);

  const stats = {
    active: missions.filter((m) => m.status === "ACTIVE").length,
    completed: missions.filter((m) => m.status === "COMPLETED").length,
    queued: missions.filter((m) => m.status === "QUEUED").length,
    failed: missions.filter((m) => m.status === "FAILED").length,
  };

  return (
    <div className="min-h-screen bg-background p-6 space-y-8">
      {/* Header */}
      <div className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="text-4xl font-bold text-foreground mb-2">
            Mission Control
          </h1>
          <p className="text-muted-foreground">
            Manage delivery missions and track progress
          </p>
        </div>
        <button
          onClick={() => setShowCreateModal(true)}
          className="bg-primary hover:bg-primary/90 text-primary-foreground font-semibold px-6 py-3 rounded-lg flex items-center gap-2 transition-all shadow-lg shadow-primary/30"
        >
          <Plus className="w-5 h-5" />
          New Mission
        </button>
      </div>

      {/* Stats Summary */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <div className="bg-card rounded-lg p-4 border border-green-500/30 shadow-sm">
          <div className="flex items-center gap-2 mb-2">
            <Clock className="w-5 h-5 text-green-500" />
            <span className="text-sm text-muted-foreground">Active</span>
          </div>
          <div className="text-2xl font-bold text-green-500">
            {stats.active}
          </div>
        </div>
        <div className="bg-card rounded-lg p-4 border border-blue-500/30 shadow-sm">
          <div className="flex items-center gap-2 mb-2">
            <CheckCircle className="w-5 h-5 text-blue-500" />
            <span className="text-sm text-muted-foreground">Completed</span>
          </div>
          <div className="text-2xl font-bold text-blue-500">
            {stats.completed}
          </div>
        </div>
        <div className="bg-card rounded-lg p-4 border border-orange-500/30 shadow-sm">
          <div className="flex items-center gap-2 mb-2">
            <AlertCircle className="w-5 h-5 text-orange-500" />
            <span className="text-sm text-muted-foreground">Queued</span>
          </div>
          <div className="text-2xl font-bold text-orange-500">
            {stats.queued}
          </div>
        </div>
        <div className="bg-card rounded-lg p-4 border border-destructive/30 shadow-sm">
          <div className="flex items-center gap-2 mb-2">
            <XCircle className="w-5 h-5 text-destructive" />
            <span className="text-sm text-muted-foreground">Failed</span>
          </div>
          <div className="text-2xl font-bold text-destructive">
            {stats.failed}
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="mb-6 flex gap-2 overflow-x-auto pb-2">
        {["all", "active", "queued", "completed", "failed"].map((status) => (
          <button
            key={status}
            onClick={() => setFilterStatus(status)}
            className={`px-4 py-2 rounded-lg font-medium transition-all whitespace-nowrap ${
              filterStatus === status
                ? "bg-primary text-primary-foreground"
                : "bg-card text-muted-foreground hover:bg-accent"
            }`}
          >
            {status.charAt(0).toUpperCase() + status.slice(1)}
          </button>
        ))}
      </div>

      {/* Main Content */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Mission List */}
        <div className="lg:col-span-2 space-y-4">
          {filteredMissions.map((mission) => (
            <div
              key={mission.id}
              onClick={() => setSelectedMission(mission.id)}
              className={`bg-card rounded-xl border cursor-pointer transition-all ${
                selectedMission === mission.id
                  ? "border-primary shadow-lg shadow-primary/20"
                  : "border-border hover:border-primary/50"
              }`}
            >
              <div className="p-6">
                <div className="flex items-start justify-between mb-4">
                  <div className="flex items-center gap-4">
                    <div className="bg-orange-500/10 p-3 rounded-lg">
                      <Package className="w-6 h-6 text-orange-500" />
                    </div>
                    <div>
                      <h3 className="text-xl font-bold text-foreground">
                        {mission.id}
                      </h3>
                      <p className="text-sm text-muted-foreground">
                        Drone: {mission.droneId}
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <div
                      className={`px-2 py-1 rounded text-xs font-bold ${getPriorityColor(mission.priority)}`}
                    >
                      {mission.priority}
                    </div>
                    <div
                      className={`px-3 py-1 rounded-lg text-sm font-semibold border flex items-center gap-1 ${getStatusColor(mission.status)}`}
                    >
                      {getStatusIcon(mission.status)}
                      {mission.status}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
                  <div className="bg-muted/30 rounded-lg p-3">
                    <div className="flex items-center gap-2 mb-1">
                      <MapPin className="w-4 h-4 text-green-500" />
                      <span className="text-xs text-muted-foreground">
                        Pickup
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-foreground">
                      {mission.pickupLocation}
                    </div>
                  </div>
                  <div className="bg-muted/30 rounded-lg p-3">
                    <div className="flex items-center gap-2 mb-1">
                      <MapPin className="w-4 h-4 text-destructive" />
                      <span className="text-xs text-muted-foreground">
                        Delivery
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-foreground">
                      {mission.deliveryLocation}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-3 mb-4 text-xs">
                  <div>
                    <div className="text-muted-foreground">Customer</div>
                    <div className="text-foreground font-semibold truncate">
                      {mission.customer}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">Weight</div>
                    <div className="text-foreground font-semibold">
                      {mission.packageWeight}kg
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">Distance</div>
                    <div className="text-foreground font-semibold">
                      {mission.distance}km
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">ETA</div>
                    <div className="text-foreground font-semibold">
                      {mission.eta}
                    </div>
                  </div>
                </div>

                {mission.status === "ACTIVE" && (
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-muted-foreground">Progress</span>
                      <span className="text-primary font-semibold">
                        {mission.progress}%
                      </span>
                    </div>
                    <div className="h-2 bg-secondary rounded-full overflow-hidden">
                      <div
                        className="h-full bg-primary transition-all"
                        style={{ width: `${mission.progress}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Mission Details Panel */}
        <div className="lg:col-span-1">
          {selected ? (
            <div className="bg-card rounded-xl border border-border sticky top-6 shadow-sm">
              <div className="p-6 border-b border-border">
                <div className="flex items-center justify-between mb-2">
                  <h2 className="text-xl font-bold text-foreground">
                    {selected.id}
                  </h2>
                  <div
                    className={`px-2 py-1 rounded text-xs font-bold ${getPriorityColor(selected.priority)}`}
                  >
                    {selected.priority}
                  </div>
                </div>
                <div
                  className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg text-sm font-semibold border ${getStatusColor(selected.status)}`}
                >
                  {getStatusIcon(selected.status)}
                  {selected.status}
                </div>
              </div>

              <div className="p-6 space-y-6">
                {/* Route Information */}
                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
                    <Route className="w-4 h-4" />
                    Route Details
                  </h3>
                  <div className="space-y-3">
                    <div className="bg-muted/30 rounded-lg p-3">
                      <div className="flex items-center gap-2 mb-1">
                        <div className="w-2 h-2 bg-green-500 rounded-full"></div>
                        <span className="text-xs text-muted-foreground">
                          Pickup
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-foreground">
                        {selected.pickupLocation}
                      </div>
                    </div>
                    <div className="pl-4 border-l-2 border-dashed border-border py-2">
                      <div className="text-xs text-muted-foreground">
                        {selected.waypoints} waypoints • {selected.distance}km
                      </div>
                    </div>
                    <div className="bg-muted/30 rounded-lg p-3">
                      <div className="flex items-center gap-2 mb-1">
                        <div className="w-2 h-2 bg-destructive rounded-full"></div>
                        <span className="text-xs text-muted-foreground">
                          Delivery
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-foreground">
                        {selected.deliveryLocation}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Customer Info */}
                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
                    <User className="w-4 h-4" />
                    Customer
                  </h3>
                  <div className="bg-muted/30 rounded-lg p-3">
                    <div className="text-sm font-semibold text-foreground mb-2">
                      {selected.customer}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      Package: {selected.packageWeight}kg
                    </div>
                  </div>
                </div>

                {/* Timeline */}
                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
                    <Calendar className="w-4 h-4" />
                    Timeline
                  </h3>
                  <div className="space-y-2">
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">Created</span>
                      <span className="text-foreground">
                        {new Date(selected.createdAt).toLocaleString()}
                      </span>
                    </div>
                    {selected.completedAt && (
                      <div className="flex justify-between text-xs">
                        <span className="text-muted-foreground">Completed</span>
                        <span className="text-foreground">
                          {new Date(selected.completedAt).toLocaleString()}
                        </span>
                      </div>
                    )}
                    {selected.status === "ACTIVE" && (
                      <div className="flex justify-between text-xs">
                        <span className="text-muted-foreground">ETA</span>
                        <span className="text-primary font-semibold">
                          {selected.eta}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Progress */}
                {selected.status === "ACTIVE" && (
                  <div>
                    <h3 className="text-sm font-semibold text-muted-foreground mb-3">
                      Progress
                    </h3>
                    <div className="space-y-2">
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">
                          Completion
                        </span>
                        <span className="text-primary font-bold">
                          {selected.progress}%
                        </span>
                      </div>
                      <div className="h-3 bg-secondary rounded-full overflow-hidden">
                        <div
                          className="h-full bg-primary transition-all"
                          style={{ width: `${selected.progress}%` }}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Action Buttons */}
                <div className="space-y-2">
                  <button className="w-full bg-primary hover:bg-primary/90 text-primary-foreground font-semibold py-3 rounded-lg transition-all">
                    Track on Map
                  </button>
                  {selected.status === "ACTIVE" && (
                    <button className="w-full bg-destructive hover:bg-destructive/90 text-destructive-foreground font-semibold py-3 rounded-lg transition-all">
                      Cancel Mission
                    </button>
                  )}
                  {selected.status === "FAILED" && (
                    <button className="w-full bg-orange-500 hover:bg-orange-600 text-white font-semibold py-3 rounded-lg transition-all">
                      Retry Mission
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-card rounded-xl border border-border p-12 text-center sticky top-6 shadow-sm">
              <Package className="w-16 h-16 text-muted-foreground/50 mx-auto mb-4" />
              <p className="text-muted-foreground">
                Select a mission to view details
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

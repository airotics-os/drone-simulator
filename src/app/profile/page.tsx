"use client";

import { useState } from "react";
import {
  User as UserIcon,
  Mail,
  Shield,
  Calendar,
  MapPin,
  Phone,
  Briefcase,
  Save,
  Camera,
  Clock,
  Award,
} from "lucide-react";
import { useUser } from "@/context/UserContext";
import { useTranslation } from "@/context/LocaleContext";

// Safe storage wrapper
const safeStorage = {
  setItem: (key: string, value: string): void => {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.setItem(key, value);
      }
    } catch (error) {
      console.warn("localStorage.setItem failed:", error);
    }
  },
};

export default function ProfilePage() {
  const { user, setUser } = useUser();
  const [isEditing, setIsEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const { t } = useTranslation();

  const [formData, setFormData] = useState({
    name: user?.name || "Admin User",
    email: user?.email || "admin@drone.com",
    role: user?.role || "System Administrator",
    phone: "+1 (555) 123-4567",
    location: "San Francisco, CA",
    department: "Operations",
    joinDate: "2024-01-15",
    timezone: "PST (UTC-8)",
  });

  const handleSave = () => {
    if (user) {
      const updatedUser = {
        ...user,
        name: formData.name,
        email: formData.email,
        role: formData.role,
        initials: formData.name
          .split(" ")
          .map((n) => n[0])
          .join("")
          .toUpperCase()
          .substring(0, 2),
      };
      setUser(updatedUser);
      safeStorage.setItem("drone_user", JSON.stringify(updatedUser));
    }

    setIsEditing(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  };

  const activityLog = [
    {
      action: t("profile.activity.login"),
      time: t("profile.activity.2hAgo"),
      type: "login",
    },
    {
      action: t("profile.activity.fleetConfig"),
      time: t("profile.activity.5hAgo"),
      type: "update",
    },
    {
      action: t("profile.activity.newMission"),
      time: t("profile.activity.1dAgo"),
      type: "create",
    },
    {
      action: t("profile.activity.reviewReports"),
      time: t("profile.activity.2dAgo"),
      type: "view",
    },
  ];

  const stats = [
    { label: t("profile.missionsManaged"), value: "247", icon: Award },
    { label: t("profile.activeSessions"), value: "1,234h", icon: Clock },
    { label: t("profile.dronesMonitored"), value: "25", icon: UserIcon },
  ];

  return (
    <div className="min-h-screen bg-background p-6 space-y-8">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-4xl font-bold text-foreground mb-2">
          {t("profile.title")}
        </h1>
        <p className="text-muted-foreground">{t("profile.subtitle")}</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Profile Card */}
        <div className="lg:col-span-1">
          <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden sticky top-6">
            {/* Cover Image */}
            <div className="h-32 bg-linear-to-r from-primary to-accent relative">
              <div className="absolute inset-0 bg-black/20"></div>
            </div>

            {/* Avatar */}
            <div className="relative px-6 pb-6">
              <div className="absolute -top-16 left-6">
                <div className="relative">
                  <div className="w-32 h-32 bg-linear-to-br from-primary to-accent rounded-full flex items-center justify-center border-4 border-card shadow-xl">
                    <span className="text-4xl font-bold text-white">
                      {user?.initials ||
                        formData.name
                          .split(" ")
                          .map((n) => n[0])
                          .join("")
                          .toUpperCase()
                          .substring(0, 2)}
                    </span>
                  </div>
                  <button className="absolute bottom-0 right-0 bg-primary hover:bg-primary/90 rounded-full p-2 text-primary-foreground shadow-lg transition-all">
                    <Camera className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="pt-20">
                <h2 className="text-2xl font-bold text-foreground mb-1">
                  {formData.name}
                </h2>
                <p className="text-primary mb-4">{formData.role}</p>

                <div className="space-y-3">
                  <div className="flex items-center gap-3 text-muted-foreground">
                    <Mail className="w-4 h-4 text-muted-foreground" />
                    <span className="text-sm">{formData.email}</span>
                  </div>
                  <div className="flex items-center gap-3 text-muted-foreground">
                    <Phone className="w-4 h-4 text-muted-foreground" />
                    <span className="text-sm">{formData.phone}</span>
                  </div>
                  <div className="flex items-center gap-3 text-muted-foreground">
                    <MapPin className="w-4 h-4 text-muted-foreground" />
                    <span className="text-sm">{formData.location}</span>
                  </div>
                  <div className="flex items-center gap-3 text-muted-foreground">
                    <Briefcase className="w-4 h-4 text-muted-foreground" />
                    <span className="text-sm">{formData.department}</span>
                  </div>
                  <div className="flex items-center gap-3 text-muted-foreground">
                    <Calendar className="w-4 h-4 text-muted-foreground" />
                    <span className="text-sm">
                      {t("profile.joined", {
                        date: new Date(formData.joinDate).toLocaleDateString(),
                      })}
                    </span>
                  </div>
                </div>

                {/* Stats */}
                <div className="mt-6 pt-6 border-t border-border">
                  <h3 className="text-sm font-semibold text-muted-foreground mb-4">
                    {t("profile.activityStats")}
                  </h3>
                  <div className="space-y-3">
                    {stats.map((stat, idx) => {
                      const Icon = stat.icon;
                      return (
                        <div
                          key={idx}
                          className="flex items-center justify-between"
                        >
                          <div className="flex items-center gap-2">
                            <Icon className="w-4 h-4 text-primary" />
                            <span className="text-sm text-muted-foreground">
                              {stat.label}
                            </span>
                          </div>
                          <span className="text-sm font-semibold text-foreground">
                            {stat.value}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Main Content */}
        <div className="lg:col-span-2 space-y-6">
          {/* Personal Information */}
          <div className="bg-card rounded-xl border border-border shadow-sm">
            <div className="p-6 border-b border-border flex items-center justify-between">
              <h2 className="text-xl font-bold text-foreground">
                {t("profile.personalInfo")}
              </h2>
              {!isEditing ? (
                <button
                  onClick={() => setIsEditing(true)}
                  className="px-4 py-2 bg-primary hover:bg-primary/90 text-primary-foreground rounded-lg transition-all"
                >
                  {t("profile.editProfile")}
                </button>
              ) : (
                <div className="flex gap-2">
                  <button
                    onClick={() => setIsEditing(false)}
                    className="px-4 py-2 bg-muted hover:bg-muted/80 text-foreground rounded-lg transition-all"
                  >
                    {t("profile.cancel")}
                  </button>
                  <button
                    onClick={handleSave}
                    className="px-4 py-2 bg-primary hover:bg-primary/90 text-primary-foreground rounded-lg transition-all flex items-center gap-2"
                  >
                    <Save className="w-4 h-4" />
                    {t("profile.saveChanges")}
                  </button>
                </div>
              )}
            </div>

            <div className="p-6">
              {saved && (
                <div className="mb-4 bg-green-500/10 border border-green-500/30 rounded-lg p-4">
                  <div className="text-sm font-semibold text-green-500">
                    {t("profile.profileUpdated")}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <label className="block text-sm font-semibold text-muted-foreground mb-2">
                    {t("profile.fullName")}
                  </label>
                  <input
                    type="text"
                    value={formData.name}
                    onChange={(e) =>
                      setFormData({ ...formData, name: e.target.value })
                    }
                    disabled={!isEditing}
                    className="w-full bg-muted/30 border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-muted-foreground mb-2">
                    {t("profile.emailAddress")}
                  </label>
                  <input
                    type="email"
                    value={formData.email}
                    onChange={(e) =>
                      setFormData({ ...formData, email: e.target.value })
                    }
                    disabled={!isEditing}
                    className="w-full bg-muted/30 border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-muted-foreground mb-2">
                    {t("profile.role")}
                  </label>
                  <input
                    type="text"
                    value={formData.role}
                    onChange={(e) =>
                      setFormData({ ...formData, role: e.target.value })
                    }
                    disabled={!isEditing}
                    className="w-full bg-muted/30 border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-muted-foreground mb-2">
                    {t("profile.phoneNumber")}
                  </label>
                  <input
                    type="tel"
                    value={formData.phone}
                    onChange={(e) =>
                      setFormData({ ...formData, phone: e.target.value })
                    }
                    disabled={!isEditing}
                    className="w-full bg-muted/30 border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-muted-foreground mb-2">
                    {t("profile.location")}
                  </label>
                  <input
                    type="text"
                    value={formData.location}
                    onChange={(e) =>
                      setFormData({ ...formData, location: e.target.value })
                    }
                    disabled={!isEditing}
                    className="w-full bg-muted/30 border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-muted-foreground mb-2">
                    {t("profile.department")}
                  </label>
                  <input
                    type="text"
                    value={formData.department}
                    onChange={(e) =>
                      setFormData({ ...formData, department: e.target.value })
                    }
                    disabled={!isEditing}
                    className="w-full bg-muted/30 border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-muted-foreground mb-2">
                    {t("profile.timezone")}
                  </label>
                  <select
                    value={formData.timezone}
                    onChange={(e) =>
                      setFormData({ ...formData, timezone: e.target.value })
                    }
                    disabled={!isEditing}
                    className="w-full bg-muted/30 border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <option value="PST (UTC-8)">PST (UTC-8)</option>
                    <option value="EST (UTC-5)">EST (UTC-5)</option>
                    <option value="CST (UTC-6)">CST (UTC-6)</option>
                    <option value="MST (UTC-7)">MST (UTC-7)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-muted-foreground mb-2">
                    {t("profile.joinDate")}
                  </label>
                  <input
                    type="date"
                    value={formData.joinDate}
                    disabled={true}
                    className="w-full bg-muted/30 border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Recent Activity */}
          <div className="bg-card rounded-xl border border-border shadow-sm">
            <div className="p-6 border-b border-border">
              <h2 className="text-xl font-bold text-foreground flex items-center gap-2">
                <Clock className="w-5 h-5 text-primary" />
                {t("profile.recentActivity")}
              </h2>
            </div>
            <div className="p-6">
              <div className="space-y-4">
                {activityLog.map((activity, idx) => (
                  <div
                    key={idx}
                    className="flex items-start gap-4 pb-4 border-b border-border last:border-0"
                  >
                    <div
                      className={`w-2 h-2 rounded-full mt-2 shrink-0 ${
                        activity.type === "login"
                          ? "bg-green-500"
                          : activity.type === "create"
                            ? "bg-primary"
                            : activity.type === "update"
                              ? "bg-orange-500"
                              : "bg-blue-500"
                      }`}
                    />
                    <div className="flex-1">
                      <div className="text-foreground font-medium">
                        {activity.action}
                      </div>
                      <div className="text-sm text-muted-foreground">
                        {activity.time}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Security Section */}
          <div className="bg-card rounded-xl border border-border shadow-sm">
            <div className="p-6 border-b border-border">
              <h2 className="text-xl font-bold text-foreground flex items-center gap-2">
                <Shield className="w-5 h-5 text-green-500" />
                {t("profile.security")}
              </h2>
            </div>
            <div className="p-6 space-y-4">
              <button className="w-full bg-muted/30 hover:bg-accent border border-border rounded-lg px-4 py-3 text-left text-foreground transition-all flex items-center justify-between">
                <span>{t("profile.changePassword")}</span>
                <span className="text-muted-foreground">→</span>
              </button>
              <button className="w-full bg-muted/30 hover:bg-accent border border-border rounded-lg px-4 py-3 text-left text-foreground transition-all flex items-center justify-between">
                <span>{t("profile.twoFactor")}</span>
                <span className="text-green-500 text-sm">
                  {t("profile.enabled")}
                </span>
              </button>
              <button className="w-full bg-muted/30 hover:bg-accent border border-border rounded-lg px-4 py-3 text-left text-foreground transition-all flex items-center justify-between">
                <span>{t("profile.activeSessions2")}</span>
                <span className="text-muted-foreground">→</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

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
  Award
} from "lucide-react";
import { useUser } from "@/context/UserContext";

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
        initials: formData.name.split(" ").map(n => n[0]).join("").toUpperCase().substring(0, 2),
      };
      setUser(updatedUser);
      safeStorage.setItem("drone_user", JSON.stringify(updatedUser));
    }
    
    setIsEditing(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  };

  const activityLog = [
    { action: "Logged in to system", time: "2 hours ago", type: "login" },
    { action: "Updated fleet configuration", time: "5 hours ago", type: "update" },
    { action: "Created new mission DEL-1240", time: "1 day ago", type: "create" },
    { action: "Reviewed system reports", time: "2 days ago", type: "view" },
  ];

  const stats = [
    { label: "Missions Managed", value: "247", icon: Award },
    { label: "Active Sessions", value: "1,234h", icon: Clock },
    { label: "Drones Monitored", value: "25", icon: UserIcon },
  ];

  return (
    <div className="min-h-screen bg-linear-to-br from-slate-900 via-slate-800 to-slate-900 p-6">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-4xl font-bold text-white mb-2">Profile</h1>
        <p className="text-slate-400">Manage your account information and preferences</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Profile Card */}
        <div className="lg:col-span-1">
          <div className="bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700 shadow-xl overflow-hidden sticky top-6">
            {/* Cover Image */}
            <div className="h-32 bg-linear-to-r from-cyan-500 to-blue-600 relative">
              <div className="absolute inset-0 bg-black/20"></div>
            </div>

            {/* Avatar */}
            <div className="relative px-6 pb-6">
              <div className="absolute -top-16 left-6">
                <div className="relative">
                  <div className="w-32 h-32 bg-linear-to-br from-cyan-500 to-blue-600 rounded-full flex items-center justify-center border-4 border-slate-800 shadow-xl">
                    <span className="text-4xl font-bold text-white">
                      {user?.initials || formData.name.split(" ").map(n => n[0]).join("").toUpperCase().substring(0, 2)}
                    </span>
                  </div>
                  <button className="absolute bottom-0 right-0 bg-cyan-500 hover:bg-cyan-600 rounded-full p-2 text-white shadow-lg transition-all">
                    <Camera className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="pt-20">
                <h2 className="text-2xl font-bold text-white mb-1">{formData.name}</h2>
                <p className="text-cyan-400 mb-4">{formData.role}</p>

                <div className="space-y-3">
                  <div className="flex items-center gap-3 text-slate-300">
                    <Mail className="w-4 h-4 text-slate-500" />
                    <span className="text-sm">{formData.email}</span>
                  </div>
                  <div className="flex items-center gap-3 text-slate-300">
                    <Phone className="w-4 h-4 text-slate-500" />
                    <span className="text-sm">{formData.phone}</span>
                  </div>
                  <div className="flex items-center gap-3 text-slate-300">
                    <MapPin className="w-4 h-4 text-slate-500" />
                    <span className="text-sm">{formData.location}</span>
                  </div>
                  <div className="flex items-center gap-3 text-slate-300">
                    <Briefcase className="w-4 h-4 text-slate-500" />
                    <span className="text-sm">{formData.department}</span>
                  </div>
                  <div className="flex items-center gap-3 text-slate-300">
                    <Calendar className="w-4 h-4 text-slate-500" />
                    <span className="text-sm">Joined {new Date(formData.joinDate).toLocaleDateString()}</span>
                  </div>
                </div>

                {/* Stats */}
                <div className="mt-6 pt-6 border-t border-slate-700">
                  <h3 className="text-sm font-semibold text-slate-400 mb-4">ACTIVITY STATS</h3>
                  <div className="space-y-3">
                    {stats.map((stat, idx) => {
                      const Icon = stat.icon;
                      return (
                        <div key={idx} className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <Icon className="w-4 h-4 text-cyan-400" />
                            <span className="text-sm text-slate-400">{stat.label}</span>
                          </div>
                          <span className="text-sm font-semibold text-white">{stat.value}</span>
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
          <div className="bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700 shadow-xl">
            <div className="p-6 border-b border-slate-700 flex items-center justify-between">
              <h2 className="text-xl font-bold text-white">Personal Information</h2>
              {!isEditing ? (
                <button
                  onClick={() => setIsEditing(true)}
                  className="px-4 py-2 bg-cyan-500 hover:bg-cyan-600 text-white rounded-lg transition-all"
                >
                  Edit Profile
                </button>
              ) : (
                <div className="flex gap-2">
                  <button
                    onClick={() => setIsEditing(false)}
                    className="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-white rounded-lg transition-all"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSave}
                    className="px-4 py-2 bg-cyan-500 hover:bg-cyan-600 text-white rounded-lg transition-all flex items-center gap-2"
                  >
                    <Save className="w-4 h-4" />
                    Save Changes
                  </button>
                </div>
              )}
            </div>

            <div className="p-6">
              {saved && (
                <div className="mb-4 bg-green-500/10 border border-green-500/30 rounded-lg p-4">
                  <div className="text-sm font-semibold text-green-400">Profile updated successfully!</div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <label className="block text-sm font-semibold text-slate-400 mb-2">
                    Full Name
                  </label>
                  <input
                    type="text"
                    value={formData.name}
                    onChange={(e) => setFormData({...formData, name: e.target.value})}
                    disabled={!isEditing}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-3 text-white focus:outline-none focus:border-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-slate-400 mb-2">
                    Email Address
                  </label>
                  <input
                    type="email"
                    value={formData.email}
                    onChange={(e) => setFormData({...formData, email: e.target.value})}
                    disabled={!isEditing}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-3 text-white focus:outline-none focus:border-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-slate-400 mb-2">
                    Role
                  </label>
                  <input
                    type="text"
                    value={formData.role}
                    onChange={(e) => setFormData({...formData, role: e.target.value})}
                    disabled={!isEditing}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-3 text-white focus:outline-none focus:border-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-slate-400 mb-2">
                    Phone Number
                  </label>
                  <input
                    type="tel"
                    value={formData.phone}
                    onChange={(e) => setFormData({...formData, phone: e.target.value})}
                    disabled={!isEditing}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-3 text-white focus:outline-none focus:border-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-slate-400 mb-2">
                    Location
                  </label>
                  <input
                    type="text"
                    value={formData.location}
                    onChange={(e) => setFormData({...formData, location: e.target.value})}
                    disabled={!isEditing}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-3 text-white focus:outline-none focus:border-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-slate-400 mb-2">
                    Department
                  </label>
                  <input
                    type="text"
                    value={formData.department}
                    onChange={(e) => setFormData({...formData, department: e.target.value})}
                    disabled={!isEditing}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-3 text-white focus:outline-none focus:border-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold text-slate-400 mb-2">
                    Timezone
                  </label>
                  <select
                    value={formData.timezone}
                    onChange={(e) => setFormData({...formData, timezone: e.target.value})}
                    disabled={!isEditing}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-3 text-white focus:outline-none focus:border-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <option value="PST (UTC-8)">PST (UTC-8)</option>
                    <option value="EST (UTC-5)">EST (UTC-5)</option>
                    <option value="CST (UTC-6)">CST (UTC-6)</option>
                    <option value="MST (UTC-7)">MST (UTC-7)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-slate-400 mb-2">
                    Join Date
                  </label>
                  <input
                    type="date"
                    value={formData.joinDate}
                    disabled={true}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-3 text-white focus:outline-none focus:border-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Recent Activity */}
          <div className="bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700 shadow-xl">
            <div className="p-6 border-b border-slate-700">
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                <Clock className="w-5 h-5 text-cyan-400" />
                Recent Activity
              </h2>
            </div>
            <div className="p-6">
              <div className="space-y-4">
                {activityLog.map((activity, idx) => (
                  <div key={idx} className="flex items-start gap-4 pb-4 border-b border-slate-700 last:border-0">
                    <div className={`w-2 h-2 rounded-full mt-2 shrink-0 ${
                      activity.type === "login" ? "bg-green-400" :
                      activity.type === "create" ? "bg-cyan-400" :
                      activity.type === "update" ? "bg-amber-400" :
                      "bg-blue-400"
                    }`} />
                    <div className="flex-1">
                      <div className="text-white font-medium">{activity.action}</div>
                      <div className="text-sm text-slate-400">{activity.time}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Security Section */}
          <div className="bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700 shadow-xl">
            <div className="p-6 border-b border-slate-700">
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                <Shield className="w-5 h-5 text-green-400" />
                Security
              </h2>
            </div>
            <div className="p-6 space-y-4">
              <button className="w-full bg-slate-900 hover:bg-slate-700 border border-slate-700 rounded-lg px-4 py-3 text-left text-white transition-all flex items-center justify-between">
                <span>Change Password</span>
                <span className="text-slate-400">→</span>
              </button>
              <button className="w-full bg-slate-900 hover:bg-slate-700 border border-slate-700 rounded-lg px-4 py-3 text-left text-white transition-all flex items-center justify-between">
                <span>Two-Factor Authentication</span>
                <span className="text-green-400 text-sm">Enabled</span>
              </button>
              <button className="w-full bg-slate-900 hover:bg-slate-700 border border-slate-700 rounded-lg px-4 py-3 text-left text-white transition-all flex items-center justify-between">
                <span>Active Sessions</span>
                <span className="text-slate-400">→</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

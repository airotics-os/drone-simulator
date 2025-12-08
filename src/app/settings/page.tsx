"use client";

import { useState } from "react";
import {
  Settings,
  User,
  Bell,
  Lock,
  Globe,
  Wifi,
  Database,
  Shield,
  Save,
  Eye,
  EyeOff,
} from "lucide-react";

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState("general");
  const [showApiKey, setShowApiKey] = useState(false);
  const [settings, setSettings] = useState({
    // General Settings
    systemName: "Drone Delivery System",
    language: "en",
    timezone: "UTC-5",
    units: "metric",

    // Notification Settings
    emailNotifications: true,
    pushNotifications: true,
    smsNotifications: false,
    lowBatteryAlert: true,
    missionCompleteAlert: true,
    systemErrorAlert: true,
    maintenanceReminder: true,

    // API Settings
    cesiumToken: "your_cesium_ion_token_here",
    mapLibreApiKey: "your_maplibre_api_key",
    weatherApiKey: "your_weather_api_key",

    // Flight Settings
    maxAltitude: 120,
    maxSpeed: 60,
    minBatteryReturn: 25,
    autoReturnEnabled: true,
    geofencingEnabled: true,

    // Security Settings
    twoFactorAuth: false,
    sessionTimeout: 30,
    passwordExpiry: 90,
  });

  const [saved, setSaved] = useState(false);

  const handleSave = () => {
    // Save settings logic here
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  };

  const tabs = [
    { id: "general", label: "General", icon: Settings },
    { id: "notifications", label: "Notifications", icon: Bell },
    { id: "api", label: "API & Integrations", icon: Database },
    { id: "flight", label: "Flight Controls", icon: Globe },
    { id: "security", label: "Security", icon: Shield },
  ];

  return (
    <div className="min-h-screen bg-background p-6 space-y-8">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-4xl font-bold text-foreground mb-2">Settings</h1>
        <p className="text-muted-foreground">
          Configure your drone delivery system
        </p>
      </div>

      {/* Settings Container */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        {/* Tabs Sidebar */}
        <div className="lg:col-span-1">
          <div className="bg-card rounded-xl border border-border p-4 sticky top-6 shadow-sm">
            <div className="space-y-2">
              {tabs.map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-all ${
                      activeTab === tab.id
                        ? "bg-primary text-primary-foreground shadow-lg shadow-primary/30"
                        : "text-muted-foreground hover:bg-accent hover:text-foreground"
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span className="font-medium">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Settings Content */}
        <div className="lg:col-span-3">
          <div className="bg-card rounded-xl border border-border shadow-sm">
            <div className="p-6 border-b border-border">
              <h2 className="text-2xl font-bold text-foreground">
                {tabs.find((t) => t.id === activeTab)?.label}
              </h2>
            </div>

            <div className="p-6">
              {/* General Settings */}
              {activeTab === "general" && (
                <div className="space-y-6">
                  <div>
                    <label className="block text-sm font-semibold text-muted-foreground mb-2">
                      System Name
                    </label>
                    <input
                      type="text"
                      value={settings.systemName}
                      onChange={(e) =>
                        setSettings({ ...settings, systemName: e.target.value })
                      }
                      className="w-full bg-background border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary"
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div>
                      <label className="block text-sm font-semibold text-muted-foreground mb-2">
                        Language
                      </label>
                      <select
                        value={settings.language}
                        onChange={(e) =>
                          setSettings({ ...settings, language: e.target.value })
                        }
                        className="w-full bg-background border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary"
                      >
                        <option value="en">English</option>
                        <option value="es">Spanish</option>
                        <option value="fr">French</option>
                        <option value="de">German</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-sm font-semibold text-muted-foreground mb-2">
                        Timezone
                      </label>
                      <select
                        value={settings.timezone}
                        onChange={(e) =>
                          setSettings({ ...settings, timezone: e.target.value })
                        }
                        className="w-full bg-background border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary"
                      >
                        <option value="UTC-5">UTC-5 (EST)</option>
                        <option value="UTC-6">UTC-6 (CST)</option>
                        <option value="UTC-7">UTC-7 (MST)</option>
                        <option value="UTC-8">UTC-8 (PST)</option>
                        <option value="UTC+0">UTC+0 (GMT)</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-muted-foreground mb-2">
                      Measurement Units
                    </label>
                    <div className="flex gap-4">
                      <button
                        onClick={() =>
                          setSettings({ ...settings, units: "metric" })
                        }
                        className={`flex-1 py-3 rounded-lg font-medium transition-all ${
                          settings.units === "metric"
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted text-muted-foreground hover:bg-accent"
                        }`}
                      >
                        Metric (km, kg)
                      </button>
                      <button
                        onClick={() =>
                          setSettings({ ...settings, units: "imperial" })
                        }
                        className={`flex-1 py-3 rounded-lg font-medium transition-all ${
                          settings.units === "imperial"
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted text-muted-foreground hover:bg-accent"
                        }`}
                      >
                        Imperial (mi, lb)
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Notification Settings */}
              {activeTab === "notifications" && (
                <div className="space-y-4">
                  <div className="bg-muted/30 rounded-lg p-4 border border-border">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-foreground font-semibold">
                          Email Notifications
                        </div>
                        <div className="text-sm text-muted-foreground">
                          Receive updates via email
                        </div>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.emailNotifications}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              emailNotifications: e.target.checked,
                            })
                          }
                          className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-muted peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
                      </label>
                    </div>
                  </div>

                  <div className="bg-muted/30 rounded-lg p-4 border border-border">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-foreground font-semibold">
                          Push Notifications
                        </div>
                        <div className="text-sm text-muted-foreground">
                          Browser push notifications
                        </div>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.pushNotifications}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              pushNotifications: e.target.checked,
                            })
                          }
                          className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-muted peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
                      </label>
                    </div>
                  </div>

                  <div className="bg-muted/30 rounded-lg p-4 border border-border">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-foreground font-semibold">
                          SMS Notifications
                        </div>
                        <div className="text-sm text-muted-foreground">
                          Text message alerts
                        </div>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.smsNotifications}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              smsNotifications: e.target.checked,
                            })
                          }
                          className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-muted peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
                      </label>
                    </div>
                  </div>

                  <div className="border-t border-border my-6 pt-6">
                    <h3 className="text-lg font-semibold text-foreground mb-4">
                      Alert Types
                    </h3>
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">
                          Low Battery Alerts
                        </span>
                        <label className="relative inline-flex items-center cursor-pointer">
                          <input
                            type="checkbox"
                            checked={settings.lowBatteryAlert}
                            onChange={(e) =>
                              setSettings({
                                ...settings,
                                lowBatteryAlert: e.target.checked,
                              })
                            }
                            className="sr-only peer"
                          />
                          <div className="w-11 h-6 bg-muted peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
                        </label>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">
                          Mission Complete
                        </span>
                        <label className="relative inline-flex items-center cursor-pointer">
                          <input
                            type="checkbox"
                            checked={settings.missionCompleteAlert}
                            onChange={(e) =>
                              setSettings({
                                ...settings,
                                missionCompleteAlert: e.target.checked,
                              })
                            }
                            className="sr-only peer"
                          />
                          <div className="w-11 h-6 bg-muted peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
                        </label>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">
                          System Errors
                        </span>
                        <label className="relative inline-flex items-center cursor-pointer">
                          <input
                            type="checkbox"
                            checked={settings.systemErrorAlert}
                            onChange={(e) =>
                              setSettings({
                                ...settings,
                                systemErrorAlert: e.target.checked,
                              })
                            }
                            className="sr-only peer"
                          />
                          <div className="w-11 h-6 bg-muted peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
                        </label>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">
                          Maintenance Reminders
                        </span>
                        <label className="relative inline-flex items-center cursor-pointer">
                          <input
                            type="checkbox"
                            checked={settings.maintenanceReminder}
                            onChange={(e) =>
                              setSettings({
                                ...settings,
                                maintenanceReminder: e.target.checked,
                              })
                            }
                            className="sr-only peer"
                          />
                          <div className="w-11 h-6 bg-muted peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
                        </label>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* API Settings */}
              {activeTab === "api" && (
                <div className="space-y-6">
                  <div>
                    <label className="block text-sm font-semibold text-muted-foreground mb-2">
                      Cesium Ion Token
                    </label>
                    <div className="relative">
                      <input
                        type={showApiKey ? "text" : "password"}
                        value={settings.cesiumToken}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            cesiumToken: e.target.value,
                          })
                        }
                        className="w-full bg-background border border-border rounded-lg px-4 py-3 pr-12 text-foreground focus:outline-none focus:border-primary font-mono text-sm"
                      />
                      <button
                        onClick={() => setShowApiKey(!showApiKey)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      >
                        {showApiKey ? (
                          <EyeOff className="w-5 h-5" />
                        ) : (
                          <Eye className="w-5 h-5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-muted-foreground mb-2">
                      MapLibre API Key
                    </label>
                    <input
                      type={showApiKey ? "text" : "password"}
                      value={settings.mapLibreApiKey}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          mapLibreApiKey: e.target.value,
                        })
                      }
                      className="w-full bg-background border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary font-mono text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-muted-foreground mb-2">
                      Weather API Key
                    </label>
                    <input
                      type={showApiKey ? "text" : "password"}
                      value={settings.weatherApiKey}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          weatherApiKey: e.target.value,
                        })
                      }
                      className="w-full bg-background border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary font-mono text-sm"
                    />
                  </div>

                  <div className="bg-blue-500/10 border border-blue-500/30 rounded-lg p-4">
                    <div className="flex items-start gap-3">
                      <Database className="w-5 h-5 text-blue-500 mt-0.5" />
                      <div>
                        <div className="text-sm font-semibold text-blue-500 mb-1">
                          API Configuration
                        </div>
                        <div className="text-xs text-muted-foreground">
                          Keep your API keys secure. Never share them publicly
                          or commit them to version control.
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Flight Settings */}
              {activeTab === "flight" && (
                <div className="space-y-6">
                  <div>
                    <label className="block text-sm font-semibold text-muted-foreground mb-2">
                      Maximum Altitude (meters)
                    </label>
                    <input
                      type="number"
                      value={settings.maxAltitude}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          maxAltitude: parseInt(e.target.value),
                        })
                      }
                      className="w-full bg-background border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-muted-foreground mb-2">
                      Maximum Speed (km/h)
                    </label>
                    <input
                      type="number"
                      value={settings.maxSpeed}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          maxSpeed: parseInt(e.target.value),
                        })
                      }
                      className="w-full bg-background border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-muted-foreground mb-2">
                      Minimum Battery for Auto-Return (%)
                    </label>
                    <input
                      type="number"
                      value={settings.minBatteryReturn}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          minBatteryReturn: parseInt(e.target.value),
                        })
                      }
                      className="w-full bg-background border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary"
                    />
                  </div>

                  <div className="space-y-4">
                    <div className="flex items-center justify-between bg-muted/30 rounded-lg p-4 border border-border">
                      <div>
                        <div className="text-foreground font-semibold">
                          Auto-Return Enabled
                        </div>
                        <div className="text-sm text-muted-foreground">
                          Automatically return drones at low battery
                        </div>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.autoReturnEnabled}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              autoReturnEnabled: e.target.checked,
                            })
                          }
                          className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-muted peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
                      </label>
                    </div>

                    <div className="flex items-center justify-between bg-muted/30 rounded-lg p-4 border border-border">
                      <div>
                        <div className="text-foreground font-semibold">
                          Geofencing Enabled
                        </div>
                        <div className="text-sm text-muted-foreground">
                          Restrict flight to designated zones
                        </div>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.geofencingEnabled}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              geofencingEnabled: e.target.checked,
                            })
                          }
                          className="sr-only peer"
                        />
                        <div className="w-11 h-6 bg-muted peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
                      </label>
                    </div>
                  </div>
                </div>
              )}

              {/* Security Settings */}
              {activeTab === "security" && (
                <div className="space-y-6">
                  <div className="flex items-center justify-between bg-muted/30 rounded-lg p-4 border border-border">
                    <div>
                      <div className="text-foreground font-semibold">
                        Two-Factor Authentication
                      </div>
                      <div className="text-sm text-muted-foreground">
                        Add an extra layer of security
                      </div>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.twoFactorAuth}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            twoFactorAuth: e.target.checked,
                          })
                        }
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-muted peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
                    </label>
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-muted-foreground mb-2">
                      Session Timeout (minutes)
                    </label>
                    <select
                      value={settings.sessionTimeout}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          sessionTimeout: parseInt(e.target.value),
                        })
                      }
                      className="w-full bg-background border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary"
                    >
                      <option value={15}>15 minutes</option>
                      <option value={30}>30 minutes</option>
                      <option value={60}>1 hour</option>
                      <option value={120}>2 hours</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-muted-foreground mb-2">
                      Password Expiry (days)
                    </label>
                    <select
                      value={settings.passwordExpiry}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          passwordExpiry: parseInt(e.target.value),
                        })
                      }
                      className="w-full bg-background border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary"
                    >
                      <option value={30}>30 days</option>
                      <option value={60}>60 days</option>
                      <option value={90}>90 days</option>
                      <option value={180}>180 days</option>
                    </select>
                  </div>

                  <div className="bg-destructive/10 border border-destructive/30 rounded-lg p-4">
                    <div className="flex items-start gap-3">
                      <Shield className="w-5 h-5 text-destructive mt-0.5" />
                      <div>
                        <div className="text-sm font-semibold text-destructive mb-1">
                          Security Notice
                        </div>
                        <div className="text-xs text-muted-foreground">
                          Enabling two-factor authentication is highly
                          recommended for production environments.
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Save Button */}
              <div className="mt-8 flex justify-end gap-3">
                <button className="px-6 py-3 bg-muted hover:bg-muted/80 text-foreground font-semibold rounded-lg transition-all">
                  Cancel
                </button>
                <button
                  onClick={handleSave}
                  className={`px-6 py-3 font-semibold rounded-lg transition-all flex items-center gap-2 ${
                    saved
                      ? "bg-green-500 text-white"
                      : "bg-primary hover:bg-primary/90 text-primary-foreground"
                  }`}
                >
                  <Save className="w-5 h-5" />
                  {saved ? "Saved!" : "Save Changes"}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

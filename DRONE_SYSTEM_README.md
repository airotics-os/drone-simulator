# 🚁 Drone Delivery Management System

A comprehensive, production-ready drone delivery management platform built with Next.js, React, TypeScript, Cesium, and MapLibre.

## 📋 Table of Contents

- [Features](#features)
- [Tech Stack](#tech-stack)
- [Pages Overview](#pages-overview)
- [Getting Started](#getting-started)
- [Project Structure](#project-structure)
- [Authentication](#authentication)
- [Configuration](#configuration)

## ✨ Features

### 🎯 Core Functionality
- **Real-time drone monitoring** with 3D/2D map visualization
- **Fleet management** with maintenance tracking
- **Mission control** for delivery operations
- **Analytics dashboard** with performance metrics
- **User authentication** and profile management
- **System settings** and configuration

### 🎨 UI/UX
- Modern, tactical dark theme with cyan accents
- Fully responsive design (mobile, tablet, desktop)
- Collapsible navigation sidebar
- Interactive data visualizations
- Real-time status updates
- Smooth animations and transitions

### 🗺️ Mapping
- **Cesium** for 3D globe visualization
- **MapLibre** for 2D map rendering
- Switch between map engines seamlessly
- Full-screen map with floating UI overlays
- Collapsible sidebars for fleet and mission data

## 🛠️ Tech Stack

- **Framework:** Next.js 15.3.2 with Turbopack
- **Language:** TypeScript
- **UI Library:** React 19.2.0
- **Styling:** Tailwind CSS
- **3D Maps:** Cesium
- **2D Maps:** MapLibre GL
- **State Management:** Zustand + React Context
- **Icons:** Lucide React
- **Package Manager:** pnpm

## 📄 Pages Overview

### 1. **Login Page** (`/`)
- Secure authentication system
- Beautiful gradient background with floating particles
- Email/password login
- Session management with localStorage

### 2. **Dashboard** (`/dashboard`)
- Command center overview
- Key performance indicators (KPIs)
- Active drone count and status
- Delivery statistics
- Recent alerts and notifications
- Quick drone status cards
- Time range filtering (1h, 24h, 7d, 30d)

### 3. **Flight Control** (`/main`)
- Interactive 3D/2D map view
- Real-time drone tracking
- Fleet status sidebar (collapsible)
- Mission queue sidebar (collapsible)
- Cesium/MapLibre engine switching
- Responsive drone status bar

### 4. **Fleet Management** (`/fleet`)
- Complete drone inventory
- Search and filter functionality
- Detailed drone information:
  - Battery level
  - System health
  - Location
  - Flight time
  - Maintenance schedules
- Interactive selection with detail panel
- Quick actions (View on Map, Schedule Maintenance, Emergency Recall)

### 5. **Missions** (`/missions`)
- Mission queue management
- Priority levels (HIGH, MEDIUM, LOW)
- Status tracking (ACTIVE, COMPLETED, QUEUED, FAILED, CANCELLED)
- Route visualization with waypoints
- Progress tracking with ETA
- Customer information
- Mission timeline
- Filter by status

### 6. **Reports & Analytics** (`/reports`)
- Performance metrics dashboard
- Delivery trends visualization
- Success vs failed delivery analytics
- Delivery distribution by zone
- Top performing drones
- Key metrics:
  - On-time delivery rate
  - Average response time
  - Fleet utilization
  - Battery efficiency
- Export functionality

### 7. **Settings** (`/settings`)
- **General Settings:** System name, language, timezone, units
- **Notifications:** Email, push, SMS alerts with customizable types
- **API & Integrations:** Cesium Ion, MapLibre, Weather API keys
- **Flight Controls:** Max altitude, max speed, auto-return, geofencing
- **Security:** Two-factor auth, session timeout, password expiry

### 8. **Profile** (`/profile`)
- User profile management
- Personal information editing
- Activity statistics
- Recent activity log
- Security settings
- Avatar customization
- Department and role information

## 🚀 Getting Started

### Prerequisites
- Node.js 18+ 
- pnpm (recommended) or npm

### Installation

1. Clone the repository:
\`\`\`bash
git clone <repository-url>
cd drone-simulator
\`\`\`

2. Install dependencies:
\`\`\`bash
pnpm install
\`\`\`

3. Set up environment variables:
\`\`\`bash
# Create .env.local file
NEXT_PUBLIC_CESIUM_ION_TOKEN=your_cesium_token_here
\`\`\`

4. Run the development server:
\`\`\`bash
pnpm dev
\`\`\`

5. Open [http://localhost:3000](http://localhost:3000) in your browser

### Default Login
Use any email and password to login (mock authentication for demo purposes)

## 📁 Project Structure

\`\`\`
src/
├── app/
│   ├── dashboard/          # Dashboard page
│   ├── fleet/              # Fleet management page
│   ├── main/               # Flight control map page
│   ├── missions/           # Mission control page
│   ├── profile/            # User profile page
│   ├── reports/            # Analytics page
│   ├── settings/           # Settings page
│   ├── layout.tsx          # Root layout with navigation
│   └── page.tsx            # Login page
├── components/
│   ├── login/              # Login page components
│   ├── map/                # Map-related components
│   │   ├── cesium/         # Cesium 3D map components
│   │   ├── maplibre/       # MapLibre 2D map components
│   │   └── ui/             # Map UI overlays (sidebars, status bar)
│   ├── navigation/         # Navigation sidebar
│   └── ui/                 # Reusable UI components
├── context/
│   ├── CesiumContext.tsx   # Cesium state management
│   ├── UIContext.tsx       # UI state management
│   ├── UserContext.tsx     # User authentication state
│   └── mapStore.ts         # Zustand store for map data
├── lib/
│   └── utils.ts            # Utility functions
└── polyfills/
    └── storage.ts          # localStorage polyfill for SSR
\`\`\`

## 🔐 Authentication

The application uses a context-based authentication system:

- **UserContext** manages authentication state
- User data persisted in localStorage
- Protected routes redirect to login when not authenticated
- Logout clears session and redirects to login page

### Using Authentication

\`\`\`typescript
import { useUser } from "@/context/UserContext";

function MyComponent() {
  const { user, login, logout, isAuthenticated } = useUser();
  
  // Access user data
  console.log(user?.name, user?.email);
  
  // Login
  await login(email, password);
  
  // Logout
  logout();
}
\`\`\`

## ⚙️ Configuration

### Map Configuration

Update Cesium token in `src/app/settings/page.tsx` or through the Settings UI:
\`\`\`typescript
cesiumToken: "your_cesium_ion_token_here"
\`\`\`

### Flight Settings

Configure flight parameters in Settings page:
- Maximum altitude (default: 120m)
- Maximum speed (default: 60 km/h)
- Minimum battery for auto-return (default: 25%)
- Auto-return enabled/disabled
- Geofencing enabled/disabled

### Notification Settings

Configure alerts in Settings page:
- Email notifications
- Push notifications
- SMS notifications
- Alert types (low battery, mission complete, system errors, maintenance)

## 🎨 Customization

### Theme Colors

Main color scheme defined in Tailwind config:
- Primary: Cyan (500)
- Secondary: Slate (800, 900)
- Accent colors: Green, Amber, Red, Purple for status indicators

### Adding New Pages

1. Create page in `src/app/[page-name]/page.tsx`
2. Add route to navigation in `src/components/navigation/NavigationSidebar.tsx`
3. Follow existing page structure for consistency

## 📊 Mock Data

All pages use mock data for demonstration. To connect to a real backend:

1. Replace mock data with API calls
2. Update state management to fetch from API
3. Add loading states and error handling
4. Implement real-time data updates via WebSocket

## 🐛 Troubleshooting

### localStorage Error
If you see localStorage errors during SSR, the polyfill in `src/polyfills/storage.ts` should handle it automatically.

### Cesium Not Loading
Ensure your Cesium Ion token is valid and set correctly in environment variables or settings.

### Map Display Issues
Check browser console for errors and ensure all map assets are properly loaded.

## 📝 License

[Your License Here]

## 🤝 Contributing

[Your Contributing Guidelines Here]

## 📧 Support

For support, email [your-email@example.com]

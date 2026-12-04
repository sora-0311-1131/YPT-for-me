"use client";

import { AuthGate, useAuth } from "@/components/AuthGate";
import { AdminShell } from "@/components/admin/AdminShell";

function AdminScreen() {
  const { logout } = useAuth();
  return <AdminShell onLogout={logout} />;
}

export default function AdminPage() {
  return (
    <AuthGate>
      <AdminScreen />
    </AuthGate>
  );
}

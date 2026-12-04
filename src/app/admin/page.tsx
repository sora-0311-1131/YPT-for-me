import { redirect } from "next/navigation";

/** The admin screen was merged into the main screen; keep old bookmarks working. */
export default function AdminPage() {
  redirect("/");
}

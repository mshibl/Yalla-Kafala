"use client";
import React from "react";
import {
  SidebarProvider,
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarTrigger,
  SidebarInset,
} from "@/components/ui/sidebar";
import {
  MessageSquare,
  Book,
  Settings,
  Image,
  Users,
  FileText,
  Mail,
  HandCoins,
  Repeat,
  TriangleAlert,
} from "lucide-react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { UserButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { councilTestMode } from "@/lib/councilTestMode";

interface AdminLayoutProps {
  children: React.ReactNode;
}

type MenuItem = {
  title: string;
  path: string;
  icon: React.ComponentType<{ className?: string }>;
};

/**
 * The donation pages, shown only to finance users (convex/lib/finance.ts).
 * The server refuses everyone else whatever the menu shows (every function
 * behind these pages calls `requireFinance`).
 */
const financeMenuItems: MenuItem[] = [
  { title: "Donations", path: "/admin/donations", icon: HandCoins },
  { title: "Monthly gifts", path: "/admin/monthly-gifts", icon: Repeat },
  {
    title: "Donation alerts",
    path: "/admin/donation-alerts",
    icon: TriangleAlert,
  },
  { title: "Email preview", path: "/admin/email-preview", icon: Mail },
];

const AdminLayout: React.FC<AdminLayoutProps> = ({ children }) => {
  const pathname = usePathname();
  const isFinance = useQuery(api.finance.queries.isFinance) === true;

  const isActive = (path: string) => {
    return pathname === path;
  };

  const menuItems: MenuItem[] = [
    {
      title: "Dashboard",
      path: "/admin",
      icon: Settings,
    },
    {
      title: "Carousel Images",
      path: "/admin/carousel",
      icon: Image,
    },
    {
      title: "Blogs",
      path: "/admin/blogs",
      icon: Book,
    },
    {
      title: "FAQs",
      path: "/admin/faqs",
      icon: MessageSquare,
    },
    {
      title: "Board Members",
      path: "/admin/board-members",
      icon: Users,
    },
    {
      title: "Resources",
      path: "/admin/resources",
      icon: FileText,
    },
    ...(isFinance ? financeMenuItems : []),
  ];

  return (
    <div className="min-h-screen bg-gray-50">
      <SidebarProvider defaultOpen={true}>
        <div className="min-h-screen flex w-full">
          <Sidebar>
            <SidebarHeader>
              <div className="p-4 flex flex-col gap-1">
                <h2 className="text-xl font-semibold text-primary">
                  Admin Dashboard
                </h2>
                <p className="text-xs text-gray-500">Yallakafala</p>
              </div>
            </SidebarHeader>
            <SidebarContent>
              <SidebarMenu>
                {menuItems.map((item) => (
                  <SidebarMenuItem key={item.title}>
                    <SidebarMenuButton
                      asChild
                      isActive={isActive(item.path)}
                      tooltip={item.title}
                    >
                      <Link href={item.path}>
                        <item.icon className="h-5 w-5" />
                        <span>{item.title}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarContent>
          </Sidebar>

          <SidebarInset>
            <div className="flex flex-col h-full">
              <header className="bg-white shadow">
                <div className="flex justify-between items-center px-6 py-4">
                  <div className="flex items-center gap-4">
                    <SidebarTrigger />
                    <h1 className="text-2xl font-semibold text-gray-800">
                      Admin Dashboard
                    </h1>
                  </div>
                  <div className="flex items-center gap-4">
                    {councilTestMode() ? (
                      // eslint-disable-next-line @next/next/no-html-link-for-pages -- an API route, not a page
                      <a
                        href="/api/council/logout"
                        className="text-sm text-gray-600 underline"
                      >
                        Test admin: sign out
                      </a>
                    ) : (
                      <UserButton />
                    )}
                  </div>
                </div>
              </header>

              <main className="flex-1 p-6">{children}</main>
            </div>
          </SidebarInset>
        </div>
      </SidebarProvider>
    </div>
  );
};

export default AdminLayout;

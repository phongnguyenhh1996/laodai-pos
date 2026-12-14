import type { SupabaseClient } from '@supabase/supabase-js';
import type { ShipStats } from '@/domain/reconcile';
import type { MethodSplit } from '@/domain/report';
import type { Money, OrderStatus } from '@/domain/types';

/** Tổng quan (mục 7, màn chủ số 1): số liệu hôm nay, tính ở server (RPC `owner_dashboard`). */

export class DashboardError extends Error {}

export interface Revenue extends MethodSplit {
  total: Money;
  orders: number;
  /** Số phần (món có định mức hộp / dĩa) của các đơn đã thu; thiếu khi server chưa áp migration. */
  portions?: number;
  /** Phần phí ship nằm trong `total` (chỉ có ở tổng, không có ở từng ngày / điểm của báo cáo). */
  ship_fee?: Money;
  /** Thống kê ship (quán ship / shipper ngoài); thiếu khi server chưa áp migration. */
  ship?: ShipStats;
}

export interface Dashboard {
  date: string;
  server_now: string;
  wait: { yellow_min: number; red_min: number };
  revenue: Revenue;
  /** Doanh thu theo quầy (mọi quầy); màn chủ chỉ hiện khi ≥ 2 quầy. */
  by_profile: Array<Revenue & { profile_id: string; profile_name: string }>;
  debt_collected: { cash: Money; transfer: Money };
  deleted: { count: number; served: number };
  open_shifts: Array<{ shift_id: string; staff_name: string; tablet_name: string; opened_at: string }>;
  active_orders: Array<{
    id: string;
    code: string;
    label: string | null;
    status: OrderStatus;
    created_at: string;
    served_at: string | null;
    total: Money;
    tablet_name: string;
  }>;
}

export async function loadDashboard(client: SupabaseClient): Promise<Dashboard> {
  const { data, error } = await client.rpc('owner_dashboard');
  if (error) throw new DashboardError(`Không tải được tổng quan: ${error.message}`);
  return data as Dashboard;
}

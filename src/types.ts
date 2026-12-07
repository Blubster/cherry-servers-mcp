export interface CherryTeam {
  id: number;
  name: string;
  href?: string;
  credit?: {
    account?: { remaining?: number; usage?: number; currency?: string };
    promo?: { remaining?: number; usage?: number; currency?: string };
    resources?: {
      pricing?: { price?: number; tax?: number; currency?: string; unit?: string };
      remaining?: { time?: number; unit?: string };
    };
  };
  billing?: {
    type?: string;
    company_name?: string;
    company_code?: string;
    vat?: { number?: string; amount?: number; valid?: boolean };
    currency?: string;
  };
  [key: string]: unknown;
}

export interface CherryProject {
  id: number;
  name: string;
  href?: string;
  bgp?: {
    enabled?: boolean;
    local_asn?: number;
  };
  [key: string]: unknown;
}

export interface CherryRegion {
  id: number;
  name: string;
  slug: string;
  region_iso_2?: string;
  location?: string;
  bgp?: {
    hosts?: string[];
    asn?: number;
  };
  [key: string]: unknown;
}

export interface CherryPricing {
  price: number;
  currency: string;
  taxed?: boolean;
  unit: string;
  id?: number;
}

export interface CherryPlanRegion {
  id: number;
  name: string;
  slug: string;
  region_iso_2?: string;
  stock_qty: number;
  spot_qty?: number;
  location?: string;
  bgp?: {
    hosts?: string[];
    asn?: number;
  };
}

export interface CherryPlan {
  id: number;
  name: string;
  slug: string;
  title?: string;
  custom?: boolean;
  type?: string;
  category?: string;
  softwares?: unknown[];
  specs?: {
    cpus?: {
      count?: number;
      name?: string;
      cores?: number;
      threads?: number;
      frequency?: number;
      unit?: string;
    };
    memory?: { count?: number; total?: number; unit?: string; name?: string };
    storage?: Array<{
      count?: number;
      name?: string;
      size?: number;
      unit?: string;
      type?: string;
    }>;
    nics?: { name?: string };
    bandwidth?: { name?: string };
  };
  pricing?: CherryPricing[];
  available_regions?: CherryPlanRegion[];
  [key: string]: unknown;
}

export interface CherryImage {
  id: number;
  name: string;
  slug: string;
  pricing?: CherryPricing[];
  [key: string]: unknown;
}

export interface CherrySshKey {
  id: number;
  label: string;
  key: string;
  fingerprint?: string;
  href?: string;
  created?: string;
  updated?: string;
  [key: string]: unknown;
}

export interface CherryServerRef {
  id?: number;
  hostname?: string;
  name?: string;
  state?: string;
  href?: string;
}

export interface CherryIpAddress {
  id: string;
  address: string;
  address_family?: number;
  cidr?: string;
  gateway?: string;
  type?: string;
  region?: CherryRegion;
  routed_to?: CherryIpAddress | { id?: string; address?: string; href?: string } | null;
  assigned_to?: CherryServerRef | Record<string, unknown> | null;
  targeted_to?: CherryServerRef | Record<string, unknown> | null;
  ptr_record?: string;
  a_record?: string;
  aaaa_record?: string;
  tags?: Record<string, string>;
  href?: string;
  [key: string]: unknown;
}

export interface CherryServer {
  id: number;
  name?: string;
  hostname?: string;
  href?: string;
  username?: string;
  password?: string;
  bmc?: {
    ip?: string;
    user?: string;
    username?: string;
    password?: string;
    [key: string]: unknown;
  };
  image?: string;
  spot_instance?: boolean;
  bgp?: {
    enabled?: boolean;
    available?: boolean;
    status?: string;
    routers?: number;
    connected?: number;
    limit?: number;
    active?: number;
  };
  project?: { id?: number; name?: string; href?: string };
  region?: CherryRegion;
  plan?: CherryPlan;
  pricing?: CherryPricing;
  state: string;
  ip_addresses?: CherryIpAddress[];
  ssh_keys?: CherrySshKey[];
  tags?: Record<string, string>;
  created_at?: string;
  termination_date?: string | null;
  [key: string]: unknown;
}

export type ServerActionType =
  | "power-on"
  | "power-off"
  | "reboot"
  | "rebuild"
  | "enter-rescue-mode"
  | "exit-rescue-mode"
  | "reset-bmc-password"
  | "create-console-access";

export interface CreateProjectBody {
  name: string;
  bgp?: boolean;
}

export interface CreateServerBody {
  plan: string;
  region: string;
  image?: string;
  hostname?: string;
  ssh_keys?: Array<string | number>;
  ip_addresses?: string[];
  user_data?: string;
  tags?: Record<string, string>;
  spot_market?: boolean;
  cycle?: string;
  discount_code?: string;
  os_partition_size?: number;
  extra_ip_addresses_count?: number;
}

export interface UpdateServerBody {
  hostname?: string;
  name?: string;
  tags?: Record<string, string>;
  bgp?: boolean;
}

export interface ServerActionBody {
  type: ServerActionType;
  image?: string;
  hostname?: string;
  password?: string;
  ssh_keys?: Array<string | number>;
  os_partition_size?: number;
  os_disk?: string;
  os_raid_level?: string;
  user_data?: string;
  allowed_ip?: string;
}

export interface CreateSshKeyBody {
  label: string;
  key: string;
}

export interface CreateIpBody {
  region: string;
  routed_to?: string;
  assigned_to?: number;
  targeted_to?: number;
  ptr_record?: string;
  a_record?: string;
  aaaa_record?: string;
  tags?: Record<string, string>;
}

export interface UpdateIpBody {
  routed_to?: string;
  assigned_to?: number;
  targeted_to?: number;
  ptr_record?: string;
  a_record?: string;
  aaaa_record?: string;
  tags?: Record<string, string>;
  configure?: string;
}

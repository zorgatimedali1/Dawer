import { apiRequest } from './http';

export interface PlanLimits {
  campaigns: number;
  customers: number;
}

export interface Plan {
  id: string;
  name: string;
  slug: string;
  priceCents: number;
  interval: string;
  features: {
    limits: PlanLimits;
    features: string[];
  };
}

export interface Subscription {
  id: string;
  status: string;
  currentPeriodStart?: string | null;
  currentPeriodEnd: string | null;
  plan: {
    id: string;
    name: string;
    slug: string;
    priceCents: number;
    interval: string;
  };
}

export interface BillingAccess {
  state: 'trial' | 'trial_expired' | 'active' | 'expired' | 'inactive' | 'none';
  canManage: boolean;
  startsAt: string | null;
  endsAt: string | null;
  plan: Plan;
}

/** A plan the merchant asked for and the owner has not activated yet. */
export interface PendingRequest {
  id: string;
  plan: { name: string; slug: string };
  createdAt: string;
}

export interface SubscribeRequestResult {
  requestId: string;
  plan: { id: string; name: string; slug: string };
  whatsappUrl: string;
}

/**
 * Effective platform switches (operator console). Absent payload = channels
 * stay disabled so a stale deployment never silently re-enables marketing.
 */
export interface MarketingFeatures {
  whatsappEnabled: boolean;
  emailEnabled: boolean;
  /** Rewards module switch; the backend default is on when the payload omits it. */
  rewardsEnabled: boolean;
  /** SMS module switch — Pro-tier only and stays off until the operator enables it. */
  smsEnabled: boolean;
  /** Loyalty card switch; default on so existing QR codes keep working. */
  loyaltyEnabled: boolean;
}

export const DEFAULT_MARKETING_FEATURES: MarketingFeatures = {
  whatsappEnabled: false,
  emailEnabled: false,
  rewardsEnabled: true,
  smsEnabled: false,
  loyaltyEnabled: true,
};

export interface BillingState {
  plans: Plan[];
  subscription: Subscription | null;
  access: BillingAccess;
  pendingRequest: PendingRequest | null;
  usage: { campaigns: number; customers: number };
  features: MarketingFeatures;
}

type RawPlan = Omit<Plan, 'features'> & {
  features?: {
    limits?: Partial<PlanLimits> | null;
    features?: unknown;
  } | null;
};

type RawAccess = Omit<BillingAccess, 'plan'> & { plan?: RawPlan | null };

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function mapPlan(plan: RawPlan): Plan {
  const limits = plan.features?.limits;
  return {
    ...plan,
    features: {
      limits: {
        campaigns: finiteNumber(limits?.campaigns) ?? 0,
        customers: finiteNumber(limits?.customers) ?? 0,
      },
      features: Array.isArray(plan.features?.features)
        ? plan.features.features.filter((feature): feature is string => typeof feature === 'string')
        : [],
    },
  };
}

export class BillingService {
  static async get(): Promise<BillingState> {
    const result = await apiRequest<{
      success: boolean;
      plans?: RawPlan[] | null;
      subscription: Subscription | null;
      access?: RawAccess | null;
      pendingRequest: PendingRequest | null;
      usage?: BillingState['usage'] | null;
      features?: MarketingFeatures | null;
    }>('GET', '/api/billing', undefined, 'Unable to load billing.');

    const plans = (result.plans ?? []).map(mapPlan);
    const starter = plans.find((plan) => plan.slug === 'starter') ?? {
      id: '',
      name: 'Starter',
      slug: 'starter',
      priceCents: 0,
      interval: '3_months',
      features: { limits: { campaigns: -1, customers: 200 }, features: [] },
    };
    const access = result.access
      ? { ...result.access, plan: mapPlan(result.access.plan ?? starter) }
      : {
          state: 'none' as const,
          canManage: false,
          startsAt: null,
          endsAt: null,
          plan: starter,
        };

    return {
      plans,
      subscription: result.subscription ?? null,
      access,
      pendingRequest: result.pendingRequest ?? null,
      usage: result.usage ?? { campaigns: 0, customers: 0 },
      features: {
        whatsappEnabled: result.features?.whatsappEnabled ?? DEFAULT_MARKETING_FEATURES.whatsappEnabled,
        emailEnabled: result.features?.emailEnabled ?? DEFAULT_MARKETING_FEATURES.emailEnabled,
        rewardsEnabled: result.features?.rewardsEnabled ?? DEFAULT_MARKETING_FEATURES.rewardsEnabled,
        smsEnabled: result.features?.smsEnabled ?? DEFAULT_MARKETING_FEATURES.smsEnabled,
        loyaltyEnabled: result.features?.loyaltyEnabled ?? DEFAULT_MARKETING_FEATURES.loyaltyEnabled,
      },
    };
  }

  /**
   * Records the plan and hands back the WhatsApp link of the SaaS owner; the
   * subscription is activated later from the operator console.
   */
  static async subscribeRequest(planSlug: string): Promise<SubscribeRequestResult> {
    return apiRequest<SubscribeRequestResult & { success: boolean }>(
      'POST',
      '/api/billing/subscribe-request',
      { planSlug },
      'Unable to send the subscription request.',
    );
  }
}

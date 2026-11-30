export type RiskCategory = "low" | "moderate" | "high" | "critical";

export interface User {
  email: string;
  name: string;
  role: "analyst" | "senior_analyst" | "admin";
  email_verified?: boolean;
  mfa_enabled?: boolean;
}

export interface RiskReason {
  code: string;
  label: string;
  detail: string;
  weight: number;
}

export interface Assessment {
  account_id: string;
  transaction_id?: string | null;
  behaviour_score: number;
  graph_score: number;
  temporal_score: number;
  identity_score: number;
  overall: number;
  category: RiskCategory;
  weights: Record<string, number>;
  reasons: RiskReason[];
  features: Record<string, number | null>;
  model_outputs: {
    isolation_forest_score?: number;
    isolation_forest_anomaly?: number;
    isolation_forest_top_features?: {
      feature: string;
      value: number;
      baseline: number;
      deviation_sigma: number;
    }[];
    xgboost_probability?: number;
    xgboost_prediction?: number;
    autoencoder_score?: number | null;
  };
  network?: {
    score: number;
    reasons: RiskReason[];
    metrics: Record<string, unknown>;
  };
  disclaimer?: string;
}

export interface Account {
  id: string;
  holder_name: string;
  account_type: string;
  country: string;
  city: string;
  currency: string;
  kyc_status: string;
  verified_income: number;
  available_funds: number;
  savings: number;
  source_of_funds: string;
  status: string;
  risk?: {
    max_risk_score: number;
    latest_alert_id?: string | null;
    alert_category?: string | null;
  };
}

export interface Transaction {
  id: string;
  sender_id: string;
  sender_name?: string | null;
  receiver_id: string;
  receiver_name?: string | null;
  amount: number;
  currency: string;
  sender_country: string;
  receiver_country: string;
  country: string;
  timestamp: string;
  tx_type: string;
  channel: string;
  status: string;
  is_cross_border: boolean;
  scenario: string;
  risk_score: number | null;
  risk_category: RiskCategory | null;
  integrity_hash: string;
}

export interface Alert {
  id: string;
  account_id: string;
  holder_name?: string | null;
  transaction_id?: string | null;
  risk_score: number;
  category: RiskCategory;
  status: string;
  title: string;
  summary: string;
  reasons: RiskReason[];
  factors: {
    behaviour?: number;
    graph?: number;
    temporal?: number;
    identity?: number;
    weights?: Record<string, number>;
    model_outputs?: Assessment["model_outputs"];
  };
  transaction_ids?: string[];
  created_at: string;
  updated_at?: string;
}

export interface GraphNode {
  id: string;
  label: string;
  country: string;
  account_type: string;
  kyc_status: string;
  risk: number;
  degree: number;
  highlighted?: boolean;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  amount: number;
  currency: string;
  timestamp: string;
  tx_type: string;
  country: string;
  is_cross_border: boolean;
  risk: number;
  scenario: string;
}

export interface GraphPayload {
  nodes: GraphNode[];
  edges: GraphEdge[];
  stats: { accounts: number; transactions: number; cross_border: number };
  cycles?: string[][];
  top_centrality?: { account_id: string; centrality: number }[];
  paths?: string[][];
  temporal_sequences?: {
    inbound_from: string;
    outbound_to: string;
    inbound_amount: number;
    outbound_amount: number;
    holding_minutes: number;
    forwarded_ratio: number;
    transaction_id: string;
  }[];
  timeline?: string[];
  hop_distances?: Record<string, number>;
  center?: string;
  risk?: { score: number; reasons: RiskReason[]; metrics: Record<string, unknown> };
  disclaimer?: string;
}

export interface SimulationStatus {
  running: boolean;
  paused: boolean;
  scenario_pack: string;
  generated: number;
  started_at: string | null;
  interval_seconds: number;
  last_transaction_id: string | null;
  active_scenario: string | null;
}

export interface DashboardSummary {
  totals: {
    transactions: number;
    accounts: number;
    alerts: number;
    open_alerts: number;
    high_risk_transactions: number;
    cross_border_transactions: number;
    transaction_volume: number;
  };
  risk_distribution: Record<RiskCategory, number>;
  recent_alerts: {
    id: string;
    account_id: string;
    risk_score: number;
    category: RiskCategory;
    status: string;
    title: string;
    created_at: string;
  }[];
  recent_suspicious: {
    id: string;
    sender_id: string;
    receiver_id: string;
    amount: number;
    currency: string;
    country: string;
    risk_score: number;
    risk_category: RiskCategory;
    timestamp: string;
  }[];
  countries: { country: string; transactions: number; volume: number }[];
  routes: { from: string; to: string; transactions: number; volume: number }[];
  activity: { day: string; transactions: number; volume: number }[];
  model_status: Record<string, unknown>;
  disclaimer: string;
  generated_at: string;
}

export interface AssistantResponse {
  answer: string;
  source: "gemini" | "local_fallback";
  model: string | null;
  context_summary: string;
  disclaimer: string;
  generated_at: string;
}

export interface ModelMetadata {
  trained_at: string;
  training_seconds: number;
  disclosure: string;
  dataset: {
    train_rows: number;
    validation_rows: number;
    test_rows: number;
    features: number;
    suspicious_share: number;
    split_strategy: string;
    scenario_mix: Record<string, number>;
  };
  isolation_forest: {
    roc_auc: number | null;
    mean_score_normal: number;
    mean_score_suspicious: number | null;
    contamination: number;
    share_flagged: number;
    calibration: string;
  };
  xgboost: {
    samples?: number;
    positives?: number;
    threshold?: number;
    precision: number;
    recall: number;
    f1: number;
    accuracy: number;
    false_positive_rate: number;
    roc_auc: number | null;
    pr_auc: number | null;
    confusion_matrix: {
      true_negative: number;
      false_positive: number;
      false_negative: number;
      true_positive: number;
    };
    feature_importance: Record<string, number>;
  };
  autoencoder: Record<string, unknown> & { status: string; runtime?: string };
  weight_calibration: {
    weights: Record<string, number>;
    univariate_auc: Record<string, number>;
  };
  model_version: string;
}

export interface SettingsPayload {
  weights: Record<string, number>;
  thresholds: Record<string, number>;
  simulation_interval_seconds: number;
  ai_configured: boolean;
  ai_model: string | null;
  database: string;
  environment: string;
  updated_at?: string | null;
}

export interface LiveEvent {
  type: string;
  data: any;
  sent_at: string;
}

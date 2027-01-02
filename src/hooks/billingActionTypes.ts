import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type {
  Customer,
  MeterRecord,
  PaymentTransaction,
  SystemSettings,
  GoogleSyncConfig,
  AuthSessionUser
} from '../types';
import type { ToastType } from '../components/modals/ToastNotification';
import type { BalanceDraftState, PendingOptimisticPayment } from '../utils/appStateHelpers';
import type { OfflineActionResult } from '../utils/offlineSync';

interface PullLatestDataOptions {
  force?: boolean;
  silent?: boolean;
  urlOverride?: string;
}

export interface BillingActionsOptions {
  settings: SystemSettings;
  customers: Customer[];
  setCustomers: Dispatch<SetStateAction<Customer[]>>;
  meterRecords: MeterRecord[];
  setMeterRecords: Dispatch<SetStateAction<MeterRecord[]>>;
  transactions: PaymentTransaction[];
  setTransactions: Dispatch<SetStateAction<PaymentTransaction[]>>;
  syncConfig: GoogleSyncConfig;
  currentUser: AuthSessionUser | null;
  isSubmittingPayment: boolean;
  setIsSubmittingPayment: Dispatch<SetStateAction<boolean>>;
  setLastConfirmedPayment: Dispatch<SetStateAction<PaymentTransaction | null>>;
  customersRef: MutableRefObject<Customer[]>;
  meterRecordsRef: MutableRefObject<MeterRecord[]>;
  transactionsRef: MutableRefObject<PaymentTransaction[]>;
  pendingBalanceDraftRef: MutableRefObject<BalanceDraftState | null>;
  getBalanceDraft: () => BalanceDraftState;
  sessionEpochRef: MutableRefObject<number>;
  customerMeterVersionRef: MutableRefObject<Map<string, number>>;
  customerPaymentVersionRef: MutableRefObject<Map<string, number>>;
  bumpCustomerMeterVersion: (targetUpper: string) => void;
  bumpCustomerPaymentVersion: (targetUpper: string) => void;
  appliedSyncSeqRef: MutableRefObject<number>;
  latestMeterOpRef: MutableRefObject<Map<string, string>>;
  inFlightPaymentsRef: MutableRefObject<Map<string, symbol>>;
  pendingOptimisticPaymentsRef: MutableRefObject<Map<string, PendingOptimisticPayment>>;
  rolledBackTxIdsRef: MutableRefObject<Set<string>>;
  pendingOrphanPhotoCleanupsRef: MutableRefObject<Map<string, { oldFotoRef?: string; status: OfflineActionResult['status'] }>>;
  showCenterPopup: (title: string, message: string, variant?: 'success' | 'queued') => void;
  showToast: (message: string, type?: ToastType, title?: string) => void;
  requestConfirm: (
    title: string,
    message: string,
    onConfirm: () => void,
    confirmText?: string,
    isDanger?: boolean
  ) => void;
  requireAdminAction: (actionLabel?: string) => boolean;
  requireWritableBackend: (actionLabel?: string) => boolean;
  pullLatestDataRef: MutableRefObject<(options?: PullLatestDataOptions) => Promise<void>>;
  currentUserRef: MutableRefObject<AuthSessionUser | null>;
}

import type { BillingActionsOptions } from './billingActionTypes';
import { useMeterActions } from './useMeterActions';
import { usePaymentActions } from './usePaymentActions';

export type { BillingActionsOptions } from './billingActionTypes';

export function useBillingActions(options: BillingActionsOptions) {
  const meter = useMeterActions(options);
  const payment = usePaymentActions(options);

  return {
    handleSaveMeter: meter.handleSaveMeter,
    handleProcessPayment: payment.handleProcessPayment,
    executeReviseMeter: meter.executeReviseMeter,
    handleReviseMeter: meter.handleReviseMeter,
    executeResetMeter: meter.executeResetMeter,
    handleResetMeter: meter.handleResetMeter,
    executeRevisePayment: payment.executeRevisePayment,
    handleRevisePayment: payment.handleRevisePayment,
    executeCancelPayment: payment.executeCancelPayment,
    handleCancelPayment: payment.handleCancelPayment
  };
}

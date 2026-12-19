import type { ServiceStatus, ServiceType } from '../types';

/**
 * Adapter interface untuk integrasi provider pulsa/PPOB/bank di masa depan.
 * Sesuai PRD §3.2 & §15, MVP menggunakan pencatatan MANUAL tanpa klaim integrasi otomatis palsu.
 */
export interface ServiceDispatchRequest {
  serviceType: ServiceType;
  provider: string;
  destination: string;
  principalAmount: number;
  referenceNo: string;
  idempotencyKey: string;
}

export interface ServiceDispatchResult {
  mode: 'MANUAL';
  status: ServiceStatus;
  externalRef: string;
  message: string;
}

export interface ServiceProviderAdapter {
  readonly mode: 'MANUAL';
  readonly providerName: string;
  submit(req: ServiceDispatchRequest): Promise<ServiceDispatchResult>;
}

export class ManualCounterAdapter implements ServiceProviderAdapter {
  readonly mode = 'MANUAL' as const;
  readonly providerName = 'Pencatatan Manual Konter';

  async submit(req: ServiceDispatchRequest): Promise<ServiceDispatchResult> {
    return {
      mode: 'MANUAL',
      status: 'pending',
      externalRef: req.referenceNo,
      message: 'Transaksi dicatat secara manual. Konfirmasi berhasil setelah pengecekan bukti pembayaran/provider.',
    };
  }
}

export const defaultServiceAdapter: ServiceProviderAdapter = new ManualCounterAdapter();

import { Member } from '@/modules/members/entities/Member';
import { Transaction } from '@/modules/transactions/entities/Transaction';
import {
  ICreateTransactionDTO,
  IFindUnclaimedUserTransactionsDTO,
} from '@/modules/transactions/dtos';

export interface ClaimTransactionAtomicallyInput {
  transactionId: string;
  memberId: string;
  claimedAt: Date;
  tokenMissionIncrement?: number;
  tokenXpBoostIncrement?: number;
  tokenSuperboostIncrement?: number;
  memberCyclePatch?: {
    monthlyBoostUsed?: boolean;
    monthlyMissionUsed?: boolean;
    monthlyResetAt?: Date | null;
    monthlyCycleAnchorAt?: Date | null;
    colabLastNotifiedTxId?: string | null;
    colabLastNotifiedCycleAt?: Date | null;
  };
}

export interface ITransactionsRepository {
  create(data: ICreateTransactionDTO): Promise<Transaction>;
  save(data: Transaction): Promise<Transaction>;
  findAllActive(): Promise<Transaction[]>;
  findAllUnclaimedPaid(): Promise<Transaction[]>;
  findUnclaimedUserTransactions(data: IFindUnclaimedUserTransactionsDTO): Promise<Transaction[]>;
  findByTransactionCode(transactionCode: string): Promise<Transaction | null>;
  findAllActiveByEmail(email: string): Promise<Transaction[]>;
  claimTransactionAtomically(
    input: ClaimTransactionAtomicallyInput,
  ): Promise<{ claimed: boolean; member: Member | null }>;
}

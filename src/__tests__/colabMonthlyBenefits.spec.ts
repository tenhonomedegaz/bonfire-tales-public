import 'reflect-metadata';
import { container } from 'tsyringe';

import { bonfireProducts } from '@/config/bonfire';
import { Member } from '@/modules/members/entities/Member';
import {
  IMembersRepository,
  UpdateColabCycleStateInput,
} from '@/modules/members/repositories/IMembersRepository';
import { PrismaMembersRepository } from '@/modules/members/repositories/prisma/PrismaMembersRepository';
import { UseMemberTokenUseCase } from '@/modules/members/useCases/UseMemberTokenUseCase';
import { SyncMemberColabCycleUseCase } from '@/modules/members/useCases/SyncMemberColabCycleUseCase';
import { InitializeLegacyColabCyclesUseCase } from '@/modules/members/useCases/InitializeLegacyColabCyclesUseCase';
import { ShowMembersWithActiveSubscriptionUseCase } from '@/modules/members/useCases/ShowMembersWithActiveSubscriptionUseCase';
import { ValidadeMembersJob } from '@/modules/members/jobs/ValidadeMembersJob';
import {
  addMonthsClampedBrazil,
  brazilDateKey,
  makeBrazilDate,
  resolveEffectiveColabState,
  toDiscordUnixSeconds,
} from '@/modules/members/utils/colabBenefits';
import { Transaction } from '@/modules/transactions/entities/Transaction';
import {
  ClaimTransactionAtomicallyInput,
  ITransactionsRepository,
} from '@/modules/transactions/repositories/ITransactionsRepository';
import { PrismaTransactionsRepository } from '@/modules/transactions/repositories/prisma/PrismaTransactionsRepository';
import { ClaimTransactionsTokensUseCase } from '@/modules/transactions/useCases/ClaimTransactionsTokensUseCase';
import { buildTokenInfoEmbed } from '@/modules/discord/commands/bonfire/subscription/showTokens';
import { buildUseTokenEmbed } from '@/modules/discord/commands/bonfire/subscription/useToken';
import { buildColabStatusEmbed } from '@/modules/discord/commands/bonfire/subscription/showActiveTransactions';
import { buildColabNotificationEmbed } from '@/modules/discord/commands/bonfire/subscription/colabNotificationEmbeds';
import { prisma } from '@/shared/infra/database/prisma';

let mockNow = makeBrazilDate(2026, 1, 15, 12, 0, 0);

jest.mock('@/shared/util/dateTime', () => {
  const actual = jest.requireActual('@/shared/util/dateTime');
  return {
    ...actual,
    nowInBrazil: () => new Date(mockNow.getTime()),
  };
});

jest.mock('@/shared/env', () => ({
  env: {
    BONFIRE_SITE_URL: 'https://example.test',
    BONFIRE_CHECKOUT_SIGNING_SECRET: 'isolated-test-signing-key',
  },
}));

jest.mock('@/shared/infra/database/prisma', () => ({
  prisma: {
    member: {
      updateMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    transaction: {
      updateMany: jest.fn(),
    },
    $transaction: jest.fn(),
  },
}));

function setMockNow(date: Date) {
  mockNow = new Date(date.getTime());
}

function datesEqualOrBothNull(a: Date | null | undefined, b: Date | null | undefined): boolean {
  if (a === null || a === undefined) {
    return b === null || b === undefined;
  }
  if (b === null || b === undefined) {
    return false;
  }
  return new Date(a).getTime() === new Date(b).getTime();
}

/**
 * Isolated in-memory repositories simulating PostgreSQL conditional atomic updates
 * (including async yield points to test genuine Promise.all concurrency races).
 */
class InMemoryMembersRepository implements IMembersRepository {
  public items = new Map<string, Member>();

  private clone(member: Member): Member {
    return {
      ...member,
      monthlyResetAt: member.monthlyResetAt ? new Date(member.monthlyResetAt) : null,
      monthlyCycleAnchorAt: member.monthlyCycleAnchorAt
        ? new Date(member.monthlyCycleAnchorAt)
        : null,
      colabLastNotifiedCycleAt: member.colabLastNotifiedCycleAt
        ? new Date(member.colabLastNotifiedCycleAt)
        : null,
      createdAt: new Date(member.createdAt),
      updatedAt: new Date(member.updatedAt),
    };
  }

  public async create(data: any): Promise<Member> {
    const member: Member = {
      id: data.id ?? `mem_${this.items.size + 1}`,
      discordUserId: data.discordUserId,
      discordUserTag: data.discordUserTag,
      email: data.email.toLowerCase(),
      tokenSuperboost: data.tokenSuperboost ?? 0,
      tokenXpBoost: data.tokenXpBoost ?? 0,
      tokenMission: data.tokenMission ?? 0,
      monthlyBoostUsed: data.monthlyBoostUsed ?? false,
      monthlyMissionUsed: data.monthlyMissionUsed ?? false,
      monthlyResetAt: data.monthlyResetAt ?? null,
      monthlyCycleAnchorAt: data.monthlyCycleAnchorAt ?? null,
      colabLastNotifiedTxId: data.colabLastNotifiedTxId ?? null,
      colabLastNotifiedCycleAt: data.colabLastNotifiedCycleAt ?? null,
      isModerator: data.isModerator ?? false,
      createdAt: new Date(mockNow),
      updatedAt: new Date(mockNow),
    };
    this.items.set(member.id, this.clone(member));
    return this.clone(member);
  }

  public async save(data: Member): Promise<Member> {
    this.items.set(data.id, this.clone({ ...data, updatedAt: new Date(mockNow) }));
    return this.clone(this.items.get(data.id)!);
  }

  public async findById(id: string): Promise<Member | null> {
    const found = this.items.get(id);
    return found ? this.clone(found) : null;
  }

  public async findByDiscordUserId(discordUserId: string): Promise<Member | null> {
    for (const m of this.items.values()) {
      if (m.discordUserId === discordUserId) return this.clone(m);
    }
    return null;
  }

  public async findByDiscordUserIdOrEmail({ discordUserId, email }: any): Promise<Member | null> {
    for (const m of this.items.values()) {
      if (m.discordUserId === discordUserId || m.email === email.toLowerCase()) {
        return this.clone(m);
      }
    }
    return null;
  }

  public async findAllByEmails({ emails }: { emails: string[] }): Promise<Member[]> {
    const set = new Set(emails.map((e) => e.toLowerCase()));
    return [...this.items.values()]
      .filter((m) => set.has(m.email.toLowerCase()))
      .map((m) => this.clone(m));
  }

  public async findAllWithVerificationDisabled(): Promise<Member[]> {
    return [];
  }

  public async consumeMonthlyBenefit(
    memberId: string,
    benefit: 'boost' | 'mission',
  ): Promise<boolean> {
    // Yield to event loop so concurrent callers overlap before atomic check-and-set
    await Promise.resolve();
    const current = this.items.get(memberId);
    if (!current) return false;
    const field = benefit === 'boost' ? 'monthlyBoostUsed' : 'monthlyMissionUsed';
    if (current[field] !== false) {
      return false;
    }
    current[field] = true;
    current.updatedAt = new Date(mockNow);
    return true;
  }

  public async consumeReserveToken(
    memberId: string,
    tokenType: 'boost' | 'missão' | 'superboost',
  ): Promise<boolean> {
    await Promise.resolve();
    const current = this.items.get(memberId);
    if (!current) return false;
    const field =
      tokenType === 'superboost'
        ? 'tokenSuperboost'
        : tokenType === 'boost'
          ? 'tokenXpBoost'
          : 'tokenMission';
    if (current[field] <= 0) {
      return false;
    }
    current[field] -= 1;
    current.updatedAt = new Date(mockNow);
    return true;
  }

  public async updateColabCycleState(input: UpdateColabCycleStateInput): Promise<boolean> {
    await Promise.resolve();
    const current = this.items.get(input.memberId);
    if (!current) return false;

    if (
      input.expectedMonthlyResetAt !== undefined &&
      !datesEqualOrBothNull(current.monthlyResetAt, input.expectedMonthlyResetAt)
    ) {
      return false;
    }
    if (
      input.expectedMonthlyCycleAnchorAt !== undefined &&
      !datesEqualOrBothNull(current.monthlyCycleAnchorAt, input.expectedMonthlyCycleAnchorAt)
    ) {
      return false;
    }
    if (
      input.expectedLastNotifiedTxId !== undefined &&
      current.colabLastNotifiedTxId !== input.expectedLastNotifiedTxId
    ) {
      return false;
    }
    if (
      input.expectedLastNotifiedCycleAt !== undefined &&
      !datesEqualOrBothNull(current.colabLastNotifiedCycleAt, input.expectedLastNotifiedCycleAt)
    ) {
      return false;
    }

    Object.assign(current, input.data, { updatedAt: new Date(mockNow) });
    return true;
  }
}

class InMemoryTransactionsRepository implements ITransactionsRepository {
  public items = new Map<string, Transaction>();

  constructor(private membersRepo: InMemoryMembersRepository) {}

  private clone(tx: Transaction): Transaction {
    return {
      ...tx,
      paymentDate: new Date(tx.paymentDate),
      expirationDate: new Date(tx.expirationDate),
      claimedAt: tx.claimedAt ? new Date(tx.claimedAt) : undefined,
      createdAt: new Date(tx.createdAt),
      updatedAt: new Date(tx.updatedAt),
    };
  }

  public async create(data: any): Promise<Transaction> {
    const tx: Transaction = {
      id: data.id ?? `tx_${this.items.size + 1}`,
      transactionCode: data.transactionCode ?? `code_${this.items.size + 1}`,
      transactionSource: data.transactionSource ?? 'ASAAS',
      paymentDate: new Date(data.paymentDate),
      expirationDate: new Date(data.expirationDate),
      subscriptionPlan: data.subscriptionPlan,
      subscriptionPeriod: data.subscriptionPeriod ?? '1m',
      subscriptionReference: data.subscriptionReference ?? '-',
      status: data.status ?? 1,
      grossAmount: data.grossAmount ?? 39.9,
      netAmount: data.netAmount ?? 39.9,
      name: data.name ?? null,
      email: data.email.toLowerCase(),
      comments: data.comments ?? null,
      claimed: data.claimed ?? false,
      claimedAt: data.claimedAt ? new Date(data.claimedAt) : undefined,
      createdAt: data.createdAt ? new Date(data.createdAt) : new Date(mockNow),
      updatedAt: data.updatedAt ? new Date(data.updatedAt) : new Date(mockNow),
    };
    this.items.set(tx.id, this.clone(tx));
    return this.clone(tx);
  }

  public async save(data: Transaction): Promise<Transaction> {
    this.items.set(data.id, this.clone({ ...data, updatedAt: new Date(mockNow) }));
    return this.clone(this.items.get(data.id)!);
  }

  private isActiveColab(tx: Transaction): boolean {
    const todayKey = brazilDateKey(mockNow);
    const expKey = brazilDateKey(tx.expirationDate);
    return (
      tx.status === 1 &&
      tx.subscriptionPlan.startsWith('colaborador-') &&
      expKey >= todayKey
    );
  }

  public async findAllActive(): Promise<Transaction[]> {
    return [...this.items.values()]
      .filter((tx) => this.isActiveColab(tx))
      .map((tx) => this.clone(tx));
  }

  public async findAllUnclaimedPaid(): Promise<Transaction[]> {
    return [...this.items.values()]
      .filter((tx) => !tx.claimed && tx.status === 1)
      .map((tx) => this.clone(tx));
  }

  public async findUnclaimedUserTransactions({ email }: { email: string }): Promise<Transaction[]> {
    return [...this.items.values()]
      .filter(
        (tx) =>
          tx.email.toLowerCase() === email.toLowerCase() && !tx.claimed && tx.status === 1,
      )
      .map((tx) => this.clone(tx));
  }

  public async findByTransactionCode(transactionCode: string): Promise<Transaction | null> {
    for (const tx of this.items.values()) {
      if (tx.transactionCode === transactionCode) return this.clone(tx);
    }
    return null;
  }

  public async findAllActiveByEmail(email: string): Promise<Transaction[]> {
    return [...this.items.values()]
      .filter((tx) => tx.email.toLowerCase() === email.toLowerCase() && this.isActiveColab(tx))
      .map((tx) => this.clone(tx));
  }

  public async claimTransactionAtomically(
    input: ClaimTransactionAtomicallyInput,
  ): Promise<{ claimed: boolean; member: Member | null }> {
    await Promise.resolve();
    const tx = this.items.get(input.transactionId);
    const member = this.membersRepo.items.get(input.memberId);

    if (!tx || tx.claimed || tx.status !== 1) {
      return {
        claimed: false,
        member: member ? await this.membersRepo.findById(member.id) : null,
      };
    }

    tx.claimed = true;
    tx.claimedAt = new Date(input.claimedAt);
    tx.updatedAt = new Date(mockNow);

    if (member) {
      member.tokenMission += input.tokenMissionIncrement ?? 0;
      member.tokenXpBoost += input.tokenXpBoostIncrement ?? 0;
      member.tokenSuperboost += input.tokenSuperboostIncrement ?? 0;
      if (input.memberCyclePatch) {
        Object.assign(member, input.memberCyclePatch);
      }
      member.updatedAt = new Date(mockNow);
    }

    return {
      claimed: true,
      member: member ? await this.membersRepo.findById(member.id) : null,
    };
  }
}

describe('BonfireBot — Monthly Colab Benefits Reformulation', () => {
  let membersRepo: InMemoryMembersRepository;
  let transactionsRepo: InMemoryTransactionsRepository;
  let useMemberToken: UseMemberTokenUseCase;
  let syncMemberColabCycle: SyncMemberColabCycleUseCase;
  let claimTransactionsTokens: ClaimTransactionsTokensUseCase;

  beforeEach(() => {
    jest.clearAllMocks();
    setMockNow(makeBrazilDate(2026, 1, 15, 12, 0, 0));
    membersRepo = new InMemoryMembersRepository();
    transactionsRepo = new InMemoryTransactionsRepository(membersRepo);
    useMemberToken = new UseMemberTokenUseCase(membersRepo, transactionsRepo);
    syncMemberColabCycle = new SyncMemberColabCycleUseCase(membersRepo, transactionsRepo);
    claimTransactionsTokens = new ClaimTransactionsTokensUseCase(transactionsRepo, membersRepo);

    container.registerInstance('MembersRepository', membersRepo);
    container.registerInstance('TransactionsRepository', transactionsRepo);
  });

  async function seedSubscriber({
    discordUserId = 'user-1',
    email = 'user1@example.test',
    plan = 'colaborador-duque-1m',
    paymentDate = makeBrazilDate(2026, 1, 15, 10, 0, 0),
    expirationDate = makeBrazilDate(2026, 2, 15, 0, 0, 0),
    tokenXpBoost = 0,
    tokenMission = 0,
    tokenSuperboost = 0,
    claimed = false,
    syncNow = true,
  }: {
    discordUserId?: string;
    email?: string;
    plan?: string;
    paymentDate?: Date;
    expirationDate?: Date;
    tokenXpBoost?: number;
    tokenMission?: number;
    tokenSuperboost?: number;
    claimed?: boolean;
    syncNow?: boolean;
  }) {
    const member = await membersRepo.create({
      discordUserId,
      discordUserTag: `${discordUserId}#0001`,
      email,
      tokenXpBoost,
      tokenMission,
      tokenSuperboost,
      isModerator: false,
    });

    const tx = await transactionsRepo.create({
      subscriptionPlan: plan,
      paymentDate,
      expirationDate,
      email,
      claimed,
      status: 1,
    });

    if (syncNow) {
      const synced = await syncMemberColabCycle.execute(member);
      return { member: synced.member, tx, syncResult: synced };
    }
    return { member, tx, syncResult: null };
  }

  // Scenarios 1, 2, 3, 4
  it('consumes monthly Boost and Mission independently without touching reserve, then falls back to reserve', async () => {
    const { member } = await seedSubscriber({
      plan: 'colaborador-duque-1m',
      tokenXpBoost: 2,
      tokenMission: 1,
    });

    // 1. First Boost uses monthly free use (no reserve deducted)
    const boost1 = await useMemberToken.execute({
      discordUserId: member.discordUserId,
      tokenType: 'boost',
    });
    expect(boost1.source).toBe('monthly');
    expect(boost1.member.monthlyBoostUsed).toBe(true);
    expect(boost1.member.monthlyMissionUsed).toBe(false);
    expect(boost1.member.tokenXpBoost).toBe(2);

    // 2. Second Boost in same cycle deducts reserve
    const boost2 = await useMemberToken.execute({
      discordUserId: member.discordUserId,
      tokenType: 'boost',
    });
    expect(boost2.source).toBe('reserve');
    expect(boost2.member.tokenXpBoost).toBe(1);

    // 3. Aventura has independent boolean from Boost
    const mission1 = await useMemberToken.execute({
      discordUserId: member.discordUserId,
      tokenType: 'missão',
    });
    expect(mission1.source).toBe('monthly');
    expect(mission1.member.monthlyMissionUsed).toBe(true);
    expect(mission1.member.tokenMission).toBe(1);

    // 4. Subscriber with 0 reserve tokens can still use available monthly benefit
    const zeroReserve = await seedSubscriber({
      discordUserId: 'user-zero',
      email: 'zero@example.test',
      plan: 'colaborador-marques-1m',
      tokenXpBoost: 0,
      tokenMission: 0,
    });
    const missionFree = await useMemberToken.execute({
      discordUserId: zeroReserve.member.discordUserId,
      tokenType: 'missão',
    });
    expect(missionFree.source).toBe('monthly');
    expect(missionFree.member.tokenMission).toBe(0);
    expect(missionFree.member.monthlyMissionUsed).toBe(true);
  });

  // Scenario 5 & plan eligibility rules
  it('denies free monthly uses to users without Colab and respects Conde/Marques tier eligibility', async () => {
    // User without any Colab transaction, even with monthlyBoostUsed === false
    const plainUser = await membersRepo.create({
      discordUserId: 'no-colab',
      discordUserTag: 'no-colab#0001',
      email: 'nocolab@example.test',
      tokenXpBoost: 0,
      tokenMission: 1,
      tokenSuperboost: 0,
      monthlyBoostUsed: false,
      monthlyMissionUsed: false,
      isModerator: false,
    });

    await expect(
      useMemberToken.execute({ discordUserId: plainUser.discordUserId, tokenType: 'boost' }),
    ).rejects.toThrow(/não possui tokens de Boost/i);

    const plainMission = await useMemberToken.execute({
      discordUserId: plainUser.discordUserId,
      tokenType: 'missão',
    });
    expect(plainMission.source).toBe('reserve');
    expect(plainMission.member.tokenMission).toBe(0);
    expect(plainMission.member.monthlyMissionUsed).toBe(false);

    // Conde gets neither monthly Boost nor monthly Mission
    const conde = await seedSubscriber({
      discordUserId: 'conde-user',
      email: 'conde@example.test',
      plan: 'colaborador-conde-1m',
    });
    await expect(
      useMemberToken.execute({ discordUserId: conde.member.discordUserId, tokenType: 'boost' }),
    ).rejects.toThrow(/não possui tokens de Boost/i);
    await expect(
      useMemberToken.execute({ discordUserId: conde.member.discordUserId, tokenType: 'missão' }),
    ).rejects.toThrow(/não possui tokens de Missão Especial/i);

    // Marques gets monthly Mission, NOT monthly Boost
    const marques = await seedSubscriber({
      discordUserId: 'marques-user',
      email: 'marques@example.test',
      plan: 'colaborador-marques-1m',
    });
    await expect(
      useMemberToken.execute({ discordUserId: marques.member.discordUserId, tokenType: 'boost' }),
    ).rejects.toThrow(/não possui tokens de Boost/i);
    const marquesMission = await useMemberToken.execute({
      discordUserId: marques.member.discordUserId,
      tokenType: 'missão',
    });
    expect(marquesMission.source).toBe('monthly');
  });

  // Scenario 6
  it('blocks free monthly usage after subscription expires while preserving reserve tokens', async () => {
    const { member } = await seedSubscriber({
      plan: 'colaborador-duque-1m',
      paymentDate: makeBrazilDate(2026, 1, 15, 10, 0, 0),
      expirationDate: makeBrazilDate(2026, 2, 15, 0, 0, 0),
      tokenXpBoost: 2,
      tokenMission: 3,
      tokenSuperboost: 1,
    });

    // Advance past expiration
    setMockNow(makeBrazilDate(2026, 2, 16, 12, 0, 0));

    const res = await useMemberToken.execute({
      discordUserId: member.discordUserId,
      tokenType: 'boost',
    });
    expect(res.source).toBe('reserve');
    expect(res.hasActiveColab).toBe(false);
    expect(res.member.tokenXpBoost).toBe(1);
    expect(res.member.tokenMission).toBe(3);
    expect(res.member.tokenSuperboost).toBe(1);
    expect(res.member.monthlyBoostUsed).toBe(false);
  });

  // Scenarios 7, 8, 9, 10, 11
  it('grants 1 use per cycle for 3m plan (never 3 upfront), rolls over without accumulation, preserves reserve, and is idempotent on repeated job runs', async () => {
    const start = makeBrazilDate(2026, 1, 15, 10, 0, 0);
    const exp = makeBrazilDate(2026, 4, 15, 0, 0, 0);
    const { member, syncResult } = await seedSubscriber({
      plan: 'colaborador-duque-3m',
      paymentDate: start,
      expirationDate: exp,
      tokenXpBoost: 4,
      tokenMission: 2,
    });

    // 7. 3m plan did NOT add 3 tokens to reserve
    expect(member.tokenXpBoost).toBe(4);
    expect(member.tokenMission).toBe(2);
    expect(syncResult?.notificationEvent).toBe('activation');

    // Use Boost in cycle 1, leave Mission unused
    await useMemberToken.execute({ discordUserId: member.discordUserId, tokenType: 'boost' });
    const afterCycle1Use = (await membersRepo.findById(member.id))!;
    expect(afterCycle1Use.monthlyBoostUsed).toBe(true);
    expect(afterCycle1Use.monthlyMissionUsed).toBe(false);

    // 11. Repeated job runs within cycle 1 do NOT reset booleans
    const repeatRun = await syncMemberColabCycle.execute(afterCycle1Use);
    expect(repeatRun.notificationEvent).toBeNull();
    expect(repeatRun.member.monthlyBoostUsed).toBe(true);

    // 8 & 10. Monthly rollover on Feb 15 restores uses and keeps reserve intact
    setMockNow(makeBrazilDate(2026, 2, 15, 10, 0, 0));
    const rollover2 = await syncMemberColabCycle.execute(repeatRun.member);
    expect(rollover2.notificationEvent).toBe('monthly_reset');
    expect(rollover2.member.monthlyBoostUsed).toBe(false);
    expect(rollover2.member.monthlyMissionUsed).toBe(false);
    expect(rollover2.member.tokenXpBoost).toBe(4);
    expect(rollover2.member.tokenMission).toBe(2);

    // 9. Unused Mission from cycle 1 did NOT accumulate (only 1 free Mission in cycle 2)
    const m1 = await useMemberToken.execute({
      discordUserId: member.discordUserId,
      tokenType: 'missão',
    });
    expect(m1.source).toBe('monthly');
    const m2 = await useMemberToken.execute({
      discordUserId: member.discordUserId,
      tokenType: 'missão',
    });
    expect(m2.source).toBe('reserve');
    expect(m2.member.tokenMission).toBe(1);

    // 11. Repeated sync in cycle 2 does NOT reset again or resend DM
    const repeatRun2 = await syncMemberColabCycle.execute(m2.member);
    expect(repeatRun2.notificationEvent).toBeNull();
    expect(repeatRun2.member.monthlyMissionUsed).toBe(true);

    // Bot offline scenario: jump past cycle 3 rollover directly to Apr 1 -> still only 1 use
    setMockNow(makeBrazilDate(2026, 4, 1, 10, 0, 0));
    const rollover3 = await syncMemberColabCycle.execute(repeatRun2.member);
    expect(rollover3.notificationEvent).toBe('monthly_reset');
    expect(rollover3.member.monthlyBoostUsed).toBe(false);
    expect(rollover3.member.monthlyMissionUsed).toBe(false);
  });

  // Scenario 12
  it('does not duplicate current-cycle benefits on early renewal', async () => {
    const { member } = await seedSubscriber({
      plan: 'colaborador-duque-1m',
      paymentDate: makeBrazilDate(2026, 1, 15, 10, 0, 0),
      expirationDate: makeBrazilDate(2026, 2, 15, 0, 0, 0),
      tokenXpBoost: 0,
    });

    await useMemberToken.execute({ discordUserId: member.discordUserId, tokenType: 'boost' });

    // Early renewal on Feb 5 before Feb 15 reset
    setMockNow(makeBrazilDate(2026, 2, 5, 12, 0, 0));
    await transactionsRepo.create({
      subscriptionPlan: 'colaborador-duque-1m',
      paymentDate: makeBrazilDate(2026, 2, 5, 12, 0, 0),
      expirationDate: makeBrazilDate(2026, 3, 5, 0, 0, 0),
      email: member.email,
      claimed: false,
      status: 1,
    });

    const syncEarly = await syncMemberColabCycle.execute(member);
    expect(syncEarly.notificationEvent).toBe('renewal');
    // Current cycle's already-used Boost stays true!
    expect(syncEarly.member.monthlyBoostUsed).toBe(true);
    expect(brazilDateKey(syncEarly.member.monthlyResetAt!)).toBe('2026-02-15');

    // Trying another Boost before Feb 15 fails because no reserve and cycle 1 already used
    await expect(
      useMemberToken.execute({ discordUserId: member.discordUserId, tokenType: 'boost' }),
    ).rejects.toThrow(/já utilizou seu uso gratuito mensal/i);

    // On Feb 15, cycle 2 rolls over cleanly
    setMockNow(makeBrazilDate(2026, 2, 15, 10, 0, 0));
    const syncRollover = await syncMemberColabCycle.execute(syncEarly.member);
    expect(syncRollover.notificationEvent).toBe('monthly_reset');
    expect(syncRollover.member.monthlyBoostUsed).toBe(false);
  });

  // Scenarios 13 & 14
  it('delivers standalone token purchases to non-Colab users and never re-claims already claimed transactions', async () => {
    // Confirm bonfireProducts config stopped cumulative Colab grants while preserving standalone tokens
    for (const p of bonfireProducts) {
      if (p.subscriptionPlanName.startsWith('colaborador-')) {
        expect(p.tokenXpBoost).toBe(0);
        expect(p.tokenMission).toBe(0);
        expect(p.tokenSuperboost).toBe(0);
      }
    }

    const nonColab = await membersRepo.create({
      discordUserId: 'buyer-1',
      discordUserTag: 'buyer#0001',
      email: 'buyer@example.test',
      tokenXpBoost: 1,
      tokenMission: 0,
      tokenSuperboost: 0,
      isModerator: false,
    });

    await transactionsRepo.create({
      subscriptionPlan: 'token-boost',
      paymentDate: mockNow,
      expirationDate: mockNow,
      email: nonColab.email,
      claimed: false,
      status: 1,
    });
    await transactionsRepo.create({
      subscriptionPlan: 'token-missao',
      paymentDate: mockNow,
      expirationDate: mockNow,
      email: nonColab.email,
      claimed: false,
      status: 1,
    });
    await transactionsRepo.create({
      subscriptionPlan: 'token-superboost',
      paymentDate: mockNow,
      expirationDate: mockNow,
      email: nonColab.email,
      claimed: false,
      status: 1,
    });
    // Already claimed legacy Colab transaction must NOT grant again
    await transactionsRepo.create({
      subscriptionPlan: 'colaborador-duque-3m',
      paymentDate: mockNow,
      expirationDate: mockNow,
      email: nonColab.email,
      claimed: true,
      status: 1,
    });

    const afterFirstClaim = await claimTransactionsTokens.execute(nonColab);
    expect(afterFirstClaim.tokenXpBoost).toBe(2);
    expect(afterFirstClaim.tokenMission).toBe(1);
    expect(afterFirstClaim.tokenSuperboost).toBe(1);

    // Second run must be a no-op
    const afterSecondClaim = await claimTransactionsTokens.execute(afterFirstClaim);
    expect(afterSecondClaim.tokenXpBoost).toBe(2);
    expect(afterSecondClaim.tokenMission).toBe(1);
    expect(afterSecondClaim.tokenSuperboost).toBe(1);
  });

  // Scenario 15
  it('prevents two simultaneous requests from consuming the same free monthly benefit', async () => {
    const { member } = await seedSubscriber({
      plan: 'colaborador-duque-1m',
      tokenXpBoost: 0,
    });

    const results = await Promise.allSettled([
      useMemberToken.execute({ discordUserId: member.discordUserId, tokenType: 'boost' }),
      useMemberToken.execute({ discordUserId: member.discordUserId, tokenType: 'boost' }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((fulfilled[0] as PromiseFulfilledResult<any>).value.source).toBe('monthly');

    // Also test when user HAS 1 reserve token: 1 gets 'monthly', 1 gets 'reserve', total 2 uses (no double monthly!)
    const withReserve = await seedSubscriber({
      discordUserId: 'race-reserve',
      email: 'racereserve@example.test',
      plan: 'colaborador-duque-1m',
      tokenXpBoost: 1,
    });
    const raceWithReserve = await Promise.all([
      useMemberToken.execute({
        discordUserId: withReserve.member.discordUserId,
        tokenType: 'boost',
      }),
      useMemberToken.execute({
        discordUserId: withReserve.member.discordUserId,
        tokenType: 'boost',
      }),
    ]);
    const sources = raceWithReserve.map((r) => r.source).sort();
    expect(sources).toEqual(['monthly', 'reserve']);
    const persisted = (await membersRepo.findById(withReserve.member.id))!;
    expect(persisted.monthlyBoostUsed).toBe(true);
    expect(persisted.tokenXpBoost).toBe(0);
  });

  // Scenario 16 + standalone delivery in ValidadeMembersJob
  it('handles blocked DMs gracefully without undoing activation/reset or duplicating DMs, and delivers standalone tokens via job', async () => {
    const { member: colabMember } = await seedSubscriber({
      discordUserId: 'dm-blocked',
      email: 'dmblocked@example.test',
      plan: 'colaborador-duque-3m',
      paymentDate: makeBrazilDate(2026, 1, 15, 10, 0, 0),
      expirationDate: makeBrazilDate(2026, 4, 15, 0, 0, 0),
      syncNow: false,
    });

    const standaloneMember = await membersRepo.create({
      discordUserId: 'standalone-only',
      discordUserTag: 'standalone#0001',
      email: 'standalone@example.test',
      tokenXpBoost: 0,
      tokenMission: 0,
      tokenSuperboost: 0,
      isModerator: false,
    });
    await transactionsRepo.create({
      subscriptionPlan: 'token-boost',
      paymentDate: mockNow,
      expirationDate: mockNow,
      email: standaloneMember.email,
      claimed: false,
      status: 1,
    });

    const dmSend = jest.fn().mockRejectedValue(new Error('Cannot send messages to this user'));
    const logSend = jest.fn().mockResolvedValue({});
    const rolesAdd = jest.fn().mockResolvedValue({});

    const fakeGuildMembers = new Map<string, any>([
      [
        colabMember.discordUserId,
        {
          user: { id: colabMember.discordUserId, tag: colabMember.discordUserTag, bot: false },
          roles: { cache: new Map(), add: rolesAdd, remove: jest.fn() },
          send: dmSend,
        },
      ],
    ]);
    (fakeGuildMembers as any).filter = (fn: (m: any) => boolean) => {
      const out = new Map<string, any>();
      for (const [k, v] of fakeGuildMembers.entries()) {
        if (fn(v)) out.set(k, v);
      }
      return out;
    };

    const fakeGuild: any = {
      id: 'guild-1',
      channels: {
        fetch: jest.fn().mockResolvedValue(null),
        cache: {
          find: () => ({ isTextBased: () => true, send: logSend }),
        },
      },
      roles: {
        cache: {
          find: (fn: (r: any) => boolean) => {
            const roles = [
              { id: 'role-sub', name: 'Colaborador' },
              { id: 'role-mod', name: 'Moderação' },
              { id: 'role-adm', name: 'Administração' },
            ];
            return roles.find(fn);
          },
        },
      },
      members: {
        fetch: jest.fn().mockResolvedValue(fakeGuildMembers),
      },
    };

    const fakeBotClient: any = {
      guilds: { cache: { find: () => fakeGuild } },
    };
    const fakeLogger: any = { log: jest.fn() };

    const job = new ValidadeMembersJob();
    await job.execute({
      botClient: fakeBotClient,
      logger: fakeLogger,
      jobData: { guildId: 'guild-1' },
    });

    expect(dmSend).toHaveBeenCalledTimes(1);
    expect(rolesAdd).toHaveBeenCalledTimes(1);
    expect(fakeLogger.log).toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('Não foi possível enviar DM'),
      expect.any(Error),
    );

    // Activation was NOT rolled back despite DM failure
    const persistedColab = (await membersRepo.findById(colabMember.id))!;
    expect(persistedColab.colabLastNotifiedTxId).toBeTruthy();
    expect(persistedColab.monthlyCycleAnchorAt).toBeTruthy();

    // Standalone buyer without Colab received their token!
    const persistedStandalone = (await membersRepo.findById(standaloneMember.id))!;
    expect(persistedStandalone.tokenXpBoost).toBe(1);

    // Re-running job must NOT retry sending activation DM
    await job.execute({
      botClient: fakeBotClient,
      logger: fakeLogger,
      jobData: { guildId: 'guild-1' },
    });
    expect(dmSend).toHaveBeenCalledTimes(1);
  });

  // Scenario 17
  it('preserves boolean state across bot restarts (new use case instances)', async () => {
    const { member } = await seedSubscriber({ plan: 'colaborador-duque-1m' });

    await useMemberToken.execute({ discordUserId: member.discordUserId, tokenType: 'boost' });

    // Simulate bot restart with brand new use case instances reading same repository
    const restartedUseMemberToken = new UseMemberTokenUseCase(membersRepo, transactionsRepo);
    const restartedSync = new SyncMemberColabCycleUseCase(membersRepo, transactionsRepo);

    const synced = await restartedSync.execute((await membersRepo.findById(member.id))!);
    expect(synced.member.monthlyBoostUsed).toBe(true);
    expect(synced.notificationEvent).toBeNull();

    await expect(
      restartedUseMemberToken.execute({
        discordUserId: member.discordUserId,
        tokenType: 'boost',
      }),
    ).rejects.toThrow(/já utilizou seu uso gratuito mensal/i);
  });

  // Scenario 18
  it('computes monthly cycles across 28/29/30/31-day months and leap years without progressive drift', () => {
    const anchor31 = makeBrazilDate(2026, 1, 31, 14, 30, 0);
    expect(brazilDateKey(addMonthsClampedBrazil(anchor31, 1))).toBe('2026-02-28');
    expect(brazilDateKey(addMonthsClampedBrazil(anchor31, 2))).toBe('2026-03-31');
    expect(brazilDateKey(addMonthsClampedBrazil(anchor31, 3))).toBe('2026-04-30');

    // Leap year 2024
    const anchorLeap = makeBrazilDate(2024, 1, 31, 10, 0, 0);
    expect(brazilDateKey(addMonthsClampedBrazil(anchorLeap, 1))).toBe('2024-02-29');
    expect(brazilDateKey(addMonthsClampedBrazil(anchorLeap, 2))).toBe('2024-03-31');

    const feb29 = makeBrazilDate(2024, 2, 29, 10, 0, 0);
    expect(brazilDateKey(addMonthsClampedBrazil(feb29, 12))).toBe('2025-02-28');
  });

  // Scenario 19
  it('preserves Superboost reserve-only behavior', async () => {
    const { member } = await seedSubscriber({
      plan: 'colaborador-duque-1m',
      tokenSuperboost: 1,
    });

    const sb1 = await useMemberToken.execute({
      discordUserId: member.discordUserId,
      tokenType: 'superboost',
    });
    expect(sb1.source).toBe('reserve');
    expect(sb1.member.tokenSuperboost).toBe(0);
    expect(sb1.member.monthlyBoostUsed).toBe(false);
    expect(sb1.member.monthlyMissionUsed).toBe(false);

    await expect(
      useMemberToken.execute({ discordUserId: member.discordUserId, tokenType: 'superboost' }),
    ).rejects.toThrow(/não possui tokens de Superboost/i);
  });

  // Commands & DM Embeds (Sections 6, 7, 8, 9)
  it('renders /token-info, /token-usar, /colab and differentiated DM embeds accurately', async () => {
    const { member, tx } = await seedSubscriber({
      plan: 'colaborador-duque-3m',
      paymentDate: makeBrazilDate(2026, 1, 15, 10, 0, 0),
      expirationDate: makeBrazilDate(2026, 4, 15, 0, 0, 0),
      tokenXpBoost: 5,
      tokenMission: 3,
      tokenSuperboost: 2,
    });

    // Use Aventura monthly
    const useRes = await useMemberToken.execute({
      discordUserId: member.discordUserId,
      tokenType: 'missão',
    });

    // /token-usar embed identifies monthly origin and remaining availability
    const useEmbedJson = buildUseTokenEmbed(useRes, member.discordUserId).toJSON();
    expect(useEmbedJson.description).toContain('Benefício gratuito mensal do Colab');
    expect(useEmbedJson.description).toContain('Disponível (1 uso)');
    expect(useEmbedJson.description).toContain('Já utilizado neste ciclo');

    // /token-info embed for active Duque shows Boost available + Aventura used + Superboost reserve
    const activeTxs = [tx];
    const colabState = resolveEffectiveColabState(useRes.member, activeTxs, mockNow);
    const infoDesc = buildTokenInfoEmbed(useRes.member, colabState).toJSON().description!;
    expect(infoDesc).toContain('💥 **Boost**: 5 tokens + 1 uso gratuito mensal');
    expect(infoDesc).toContain('⚔️ **Aventura**: 3 tokens — uso mensal já utilizado');
    expect(infoDesc).toContain('🚀 **Superboost**: 2 tokens');

    // /token-info without active Colab omits monthly benefit line even if booleans are false
    const noColabState = resolveEffectiveColabState(
      { ...useRes.member, monthlyBoostUsed: false, monthlyMissionUsed: false },
      [],
      mockNow,
    );
    const noColabDesc = buildTokenInfoEmbed(useRes.member, noColabState).toJSON().description!;
    expect(noColabDesc).not.toContain('uso gratuito mensal');
    expect(noColabDesc).not.toContain('uso mensal já utilizado');

    // /colab embed distinguishes monthly reset timestamp from total expiration timestamp
    const colabFields = buildColabStatusEmbed(useRes.member, activeTxs, mockNow).toJSON().fields!;
    const expUnix = toDiscordUnixSeconds(colabState.effectiveExpiration!);
    const resetUnix = toDiscordUnixSeconds(colabState.nextResetAt!);
    expect(expUnix).not.toBe(resetUnix);
    expect(colabFields.find((f) => f.name.includes('vencimento'))?.value).toBe(`<t:${expUnix}:F>`);
    expect(colabFields.find((f) => f.name.includes('Tempo restante'))?.value).toBe(`<t:${expUnix}:R>`);
    expect(colabFields.find((f) => f.name.includes('Próximo reset'))?.value).toContain(
      `<t:${resetUnix}:F>`,
    );

    // DM embeds differentiate activation, renewal and monthly_reset
    const actEmbed = buildColabNotificationEmbed({
      event: 'activation',
      member: useRes.member,
      colabState,
    }).toJSON();
    const renEmbed = buildColabNotificationEmbed({
      event: 'renewal',
      member: useRes.member,
      colabState,
    }).toJSON();
    const rstEmbed = buildColabNotificationEmbed({
      event: 'monthly_reset',
      member: useRes.member,
      colabState,
    }).toJSON();

    expect(actEmbed.title).not.toBe(renEmbed.title);
    expect(renEmbed.title).not.toBe(rstEmbed.title);
    expect(actEmbed.description).not.toBe(renEmbed.description);
    for (const embed of [actEmbed, renEmbed, rstEmbed]) {
      const joined = JSON.stringify(embed);
      expect(joined).toContain('Duque / Duquesa');
      expect(joined).toContain('Trimestral (3 meses)');
      expect(joined).toContain('permanecem intactos');
      expect(joined).toContain(`<t:${expUnix}:F>`);
      expect(joined).toContain(`<t:${resetUnix}:F>`);
    }
  });

  // Section 10: Legacy transition initialization
  it('initializes legacy claimed Colab members conservatively without altering reserve tokens', async () => {
    const legacy = await membersRepo.create({
      discordUserId: 'legacy-1',
      discordUserTag: 'legacy#0001',
      email: 'legacy@example.test',
      tokenXpBoost: 3,
      tokenMission: 3,
      tokenSuperboost: 1,
      isModerator: false,
    });

    await transactionsRepo.create({
      subscriptionPlan: 'colaborador-duque-3m',
      paymentDate: makeBrazilDate(2025, 12, 10, 10, 0, 0),
      expirationDate: makeBrazilDate(2026, 3, 10, 0, 0, 0),
      email: legacy.email,
      claimed: true,
      claimedAt: makeBrazilDate(2025, 12, 10, 10, 1, 0),
      status: 1,
    });

    const transitionUseCase = new InitializeLegacyColabCyclesUseCase(membersRepo, transactionsRepo);
    const dryRun = await transitionUseCase.execute({ dryRun: true, now: mockNow });
    expect(dryRun.transitioned).toBe(1);
    expect((await membersRepo.findById(legacy.id))!.monthlyCycleAnchorAt).toBeNull();

    const applied = await transitionUseCase.execute({ dryRun: false, now: mockNow });
    expect(applied.transitioned).toBe(1);

    const after = (await membersRepo.findById(legacy.id))!;
    expect(after.tokenXpBoost).toBe(3);
    expect(after.tokenMission).toBe(3);
    expect(after.tokenSuperboost).toBe(1);
    expect(after.monthlyBoostUsed).toBe(true);
    expect(after.monthlyMissionUsed).toBe(true);
    expect(after.colabLastNotifiedTxId).toBeTruthy();

    // Idempotent second run skips already initialized
    const secondRun = await transitionUseCase.execute({ dryRun: false, now: mockNow });
    expect(secondRun.alreadyInitialized).toBe(1);
    expect(secondRun.transitioned).toBe(0);
  });

  // Prisma repository atomic conditional update contracts
  it('uses conditional Prisma updateMany and $transaction for atomic concurrency safety', async () => {
    const prismaMembersRepo = new PrismaMembersRepository();
    (prisma.member.updateMany as jest.Mock).mockResolvedValue({ count: 1 });

    const monthlyOk = await prismaMembersRepo.consumeMonthlyBenefit('m-1', 'boost');
    expect(monthlyOk).toBe(true);
    expect(prisma.member.updateMany).toHaveBeenCalledWith({
      where: { id: 'm-1', monthlyBoostUsed: false },
      data: { monthlyBoostUsed: true },
    });

    const reserveOk = await prismaMembersRepo.consumeReserveToken('m-1', 'missão');
    expect(reserveOk).toBe(true);
    expect(prisma.member.updateMany).toHaveBeenCalledWith({
      where: { id: 'm-1', tokenMission: { gt: 0 } },
      data: { tokenMission: { decrement: 1 } },
    });

    const prismaTxRepo = new PrismaTransactionsRepository();
    const txUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
    const memberUpdate = jest.fn().mockResolvedValue({
      id: 'm-1',
      discordUserId: 'u-1',
      discordUserTag: 'u#1',
      email: 'u@example.test',
      tokenSuperboost: 0,
      tokenXpBoost: 1,
      tokenMission: 0,
      monthlyBoostUsed: false,
      monthlyMissionUsed: false,
      monthlyResetAt: null,
      monthlyCycleAnchorAt: null,
      colabLastNotifiedTxId: null,
      colabLastNotifiedCycleAt: null,
      isModerator: false,
      createdAt: mockNow,
      updatedAt: mockNow,
    });
    (prisma.$transaction as jest.Mock).mockImplementation(async (fn: any) =>
      fn({
        transaction: { updateMany: txUpdateMany },
        member: { update: memberUpdate, findUnique: jest.fn() },
      }),
    );

    const claimRes = await prismaTxRepo.claimTransactionAtomically({
      transactionId: 'tx-1',
      memberId: 'm-1',
      claimedAt: mockNow,
      tokenXpBoostIncrement: 1,
    });

    expect(claimRes.claimed).toBe(true);
    expect(txUpdateMany).toHaveBeenCalledWith({
      where: { id: 'tx-1', claimed: false, status: 1 },
      data: { claimed: true, claimedAt: mockNow },
    });
    expect(memberUpdate).toHaveBeenCalledWith({
      where: { id: 'm-1' },
      data: { tokenXpBoost: { increment: 1 } },
    });
  });
});

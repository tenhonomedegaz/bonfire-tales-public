import { startOfDay } from 'date-fns';

import { Member } from '@/modules/members/entities/Member';
import { PrismaMemberMapper } from '@/modules/members/repositories/prisma/mappers/PrismaMemberMapper';
import { Transaction } from '@/modules/transactions/entities/Transaction';
import {
  ClaimTransactionAtomicallyInput,
  ITransactionsRepository,
} from '@/modules/transactions/repositories/ITransactionsRepository';
import { PrismaTransactionMapper } from '@/modules/transactions/repositories/prisma/mappers/PrismaTransactionMapper';
import {
  ICreateTransactionDTO,
  IFindUnclaimedUserTransactionsDTO,
} from '@/modules/transactions/dtos';
import { prisma } from '@/shared/infra/database/prisma';
import { nowInBrazil } from '@/shared/util/dateTime';

export class PrismaTransactionsRepository implements ITransactionsRepository {
  public async create(data: ICreateTransactionDTO): Promise<Transaction> {
    const transaction = await prisma.transaction.create({
      data: {
        ...data,
      },
    });
    return PrismaTransactionMapper.toDomain(transaction);
  }

  public async save(data: Transaction): Promise<Transaction> {
    const raw = PrismaTransactionMapper.toPersistence(data);
    const { id, ...updateData } = raw;

    const transaction = await prisma.transaction.update({
      where: { id },
      data: updateData,
    });

    return PrismaTransactionMapper.toDomain(transaction);
  }

  public async findAllActive(): Promise<Transaction[]> {
    const today = startOfDay(nowInBrazil());
    const transactions = await prisma.transaction.findMany({
      where: {
        expirationDate: { gte: today },
        subscriptionPlan: { startsWith: 'colaborador-' },
        status: 1,
      },
    });
    return transactions.map(PrismaTransactionMapper.toDomain);
  }

  public async findAllActiveByEmail(email: string): Promise<Transaction[]> {
    const today = startOfDay(nowInBrazil());
    const transactions = await prisma.transaction.findMany({
      where: {
        email,
        expirationDate: { gte: today },
        subscriptionPlan: { startsWith: 'colaborador-' },
        status: 1,
      },
    });
    return transactions.map(PrismaTransactionMapper.toDomain);
  }

  public async findAllUnclaimedPaid(): Promise<Transaction[]> {
    const transactions = await prisma.transaction.findMany({
      where: {
        claimed: false,
        status: 1,
      },
    });
    return transactions.map(PrismaTransactionMapper.toDomain);
  }

  public async findUnclaimedUserTransactions({
    email,
  }: IFindUnclaimedUserTransactionsDTO): Promise<Transaction[]> {
    const transactions = await prisma.transaction.findMany({
      where: {
        email: { equals: email, mode: 'insensitive' },
        claimed: false,
        status: 1,
      },
    });
    return transactions.map(PrismaTransactionMapper.toDomain);
  }

  public async findByTransactionCode(transactionCode: string): Promise<Transaction | null> {
    const transaction = await prisma.transaction.findUnique({
      where: { transactionCode },
    });
    return transaction ? PrismaTransactionMapper.toDomain(transaction) : null;
  }

  public async claimTransactionAtomically({
    transactionId,
    memberId,
    claimedAt,
    tokenMissionIncrement = 0,
    tokenXpBoostIncrement = 0,
    tokenSuperboostIncrement = 0,
    memberCyclePatch,
  }: ClaimTransactionAtomicallyInput): Promise<{ claimed: boolean; member: Member | null }> {
    return prisma.$transaction(async (tx) => {
      const claimResult = await tx.transaction.updateMany({
        where: {
          id: transactionId,
          claimed: false,
          status: 1,
        },
        data: {
          claimed: true,
          claimedAt,
        },
      });

      if (claimResult.count === 0) {
        const existingMember = await tx.member.findUnique({ where: { id: memberId } });
        return {
          claimed: false,
          member: existingMember ? PrismaMemberMapper.toDomain(existingMember) : null,
        };
      }

      const memberUpdateData: Record<string, unknown> = {};
      if (tokenMissionIncrement > 0) {
        memberUpdateData.tokenMission = { increment: tokenMissionIncrement };
      }
      if (tokenXpBoostIncrement > 0) {
        memberUpdateData.tokenXpBoost = { increment: tokenXpBoostIncrement };
      }
      if (tokenSuperboostIncrement > 0) {
        memberUpdateData.tokenSuperboost = { increment: tokenSuperboostIncrement };
      }
      if (memberCyclePatch) {
        Object.assign(memberUpdateData, memberCyclePatch);
      }

      const updatedMember =
        Object.keys(memberUpdateData).length > 0
          ? await tx.member.update({
              where: { id: memberId },
              data: memberUpdateData,
            })
          : await tx.member.findUnique({ where: { id: memberId } });

      return {
        claimed: true,
        member: updatedMember ? PrismaMemberMapper.toDomain(updatedMember) : null,
      };
    });
  }
}

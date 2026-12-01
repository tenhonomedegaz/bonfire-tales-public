import { Member } from '@/modules/members/entities/Member';
import {
  IMembersRepository,
  UpdateColabCycleStateInput,
} from '@/modules/members/repositories/IMembersRepository';
import { PrismaMemberMapper } from '@/modules/members/repositories/prisma/mappers/PrismaMemberMapper';
import {
  ICreateMemberDTO,
  IFindAllByEmailsDTO,
  IFindByDiscordUserIdOrEmailDTO,
} from '@/modules/members/dtos';
import { prisma } from '@/shared/infra/database/prisma';

export class PrismaMembersRepository implements IMembersRepository {
  public async create(data: ICreateMemberDTO): Promise<Member> {
    const member = await prisma.member.create({
      data,
    });
    return PrismaMemberMapper.toDomain(member);
  }

  public async save(data: Member): Promise<Member> {
    const raw = PrismaMemberMapper.toPersistence(data);
    const { id, ...updateData } = raw;

    const member = await prisma.member.update({
      where: { id },
      data: updateData,
    });

    if (!member) {
      throw new Error('Usuário inválido');
    }

    return PrismaMemberMapper.toDomain(member);
  }

  public async findById(id: string): Promise<Member | null> {
    const member = await prisma.member.findUnique({
      where: { id },
    });
    return member ? PrismaMemberMapper.toDomain(member) : null;
  }

  public async findByDiscordUserId(discordUserId: string): Promise<Member | null> {
    const member = await prisma.member.findUnique({
      where: { discordUserId },
    });
    return member ? PrismaMemberMapper.toDomain(member) : null;
  }

  public async findByDiscordUserIdOrEmail({
    discordUserId,
    email,
  }: IFindByDiscordUserIdOrEmailDTO): Promise<Member | null> {
    const member = await prisma.member.findFirst({
      where: {
        OR: [{ discordUserId }, { email }],
      },
    });
    return member ? PrismaMemberMapper.toDomain(member) : null;
  }

  public async findAllByEmails({ emails }: IFindAllByEmailsDTO): Promise<Member[]> {
    const members = await prisma.member.findMany({
      where: {
        email: { in: emails },
      },
    });
    return members.map(PrismaMemberMapper.toDomain);
  }

  public async findAllWithVerificationDisabled(): Promise<Member[]> {
    const members = await prisma.member.findMany({
      where: {
        OR: [{ skipValidation: true }, { isAdmin: true }],
      },
    });
    return members.map(PrismaMemberMapper.toDomain);
  }

  public async consumeMonthlyBenefit(
    memberId: string,
    benefit: 'boost' | 'mission',
  ): Promise<boolean> {
    const field = benefit === 'boost' ? 'monthlyBoostUsed' : 'monthlyMissionUsed';
    const result = await prisma.member.updateMany({
      where: {
        id: memberId,
        [field]: false,
      },
      data: {
        [field]: true,
      },
    });
    return result.count > 0;
  }

  public async consumeReserveToken(
    memberId: string,
    tokenType: 'boost' | 'missão' | 'superboost',
  ): Promise<boolean> {
    const field =
      tokenType === 'superboost'
        ? 'tokenSuperboost'
        : tokenType === 'boost'
          ? 'tokenXpBoost'
          : 'tokenMission';

    const result = await prisma.member.updateMany({
      where: {
        id: memberId,
        [field]: { gt: 0 },
      },
      data: {
        [field]: { decrement: 1 },
      },
    });
    return result.count > 0;
  }

  public async updateColabCycleState({
    memberId,
    expectedMonthlyResetAt,
    expectedMonthlyCycleAnchorAt,
    expectedLastNotifiedTxId,
    expectedLastNotifiedCycleAt,
    data,
  }: UpdateColabCycleStateInput): Promise<boolean> {
    const where: Record<string, unknown> = { id: memberId };

    if (expectedMonthlyResetAt !== undefined) {
      where.monthlyResetAt = expectedMonthlyResetAt;
    }
    if (expectedMonthlyCycleAnchorAt !== undefined) {
      where.monthlyCycleAnchorAt = expectedMonthlyCycleAnchorAt;
    }
    if (expectedLastNotifiedTxId !== undefined) {
      where.colabLastNotifiedTxId = expectedLastNotifiedTxId;
    }
    if (expectedLastNotifiedCycleAt !== undefined) {
      where.colabLastNotifiedCycleAt = expectedLastNotifiedCycleAt;
    }

    const result = await prisma.member.updateMany({
      where,
      data,
    });
    return result.count > 0;
  }
}

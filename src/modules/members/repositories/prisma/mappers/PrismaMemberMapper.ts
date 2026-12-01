import { Member } from '@/modules/members/entities/Member';
import { Member as PrismaMember } from '@prisma/client';

export class PrismaMemberMapper {
  static toDomain(member: PrismaMember): Member {
    return {
      id: member.id,
      discordUserId: member.discordUserId,
      discordUserTag: member.discordUserTag,
      email: member.email,
      tokenSuperboost: member.tokenSuperboost,
      tokenXpBoost: member.tokenXpBoost,
      tokenMission: member.tokenMission,
      monthlyBoostUsed: member.monthlyBoostUsed ?? false,
      monthlyMissionUsed: member.monthlyMissionUsed ?? false,
      monthlyResetAt: member.monthlyResetAt ?? null,
      monthlyCycleAnchorAt: member.monthlyCycleAnchorAt ?? null,
      colabLastNotifiedTxId: member.colabLastNotifiedTxId ?? null,
      colabLastNotifiedCycleAt: member.colabLastNotifiedCycleAt ?? null,
      isModerator: member.isModerator,
      createdAt: member.createdAt,
      updatedAt: member.updatedAt,
    };
  }

  static toPersistence(member: Member): any {
    return {
      id: member.id,
      discordUserId: member.discordUserId,
      discordUserTag: member.discordUserTag,
      email: member.email,
      tokenSuperboost: member.tokenSuperboost,
      tokenXpBoost: member.tokenXpBoost,
      tokenMission: member.tokenMission,
      monthlyBoostUsed: member.monthlyBoostUsed,
      monthlyMissionUsed: member.monthlyMissionUsed,
      monthlyResetAt: member.monthlyResetAt,
      monthlyCycleAnchorAt: member.monthlyCycleAnchorAt,
      colabLastNotifiedTxId: member.colabLastNotifiedTxId,
      colabLastNotifiedCycleAt: member.colabLastNotifiedCycleAt,
      isModerator: member.isModerator,
      createdAt: member.createdAt,
      updatedAt: member.updatedAt,
    };
  }
}

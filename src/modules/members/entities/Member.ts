export interface Member {
  id: string;
  discordUserId: string;
  discordUserTag: string;
  email: string;
  tokenSuperboost: number;
  tokenXpBoost: number;
  tokenMission: number;
  monthlyBoostUsed: boolean;
  monthlyMissionUsed: boolean;
  monthlyResetAt: Date | null;
  monthlyCycleAnchorAt: Date | null;
  colabLastNotifiedTxId: string | null;
  colabLastNotifiedCycleAt: Date | null;
  isModerator: boolean;
  createdAt: Date;
  updatedAt: Date;
}

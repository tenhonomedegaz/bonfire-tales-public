import { Member } from '@/modules/members/entities/Member';
import {
  ICreateMemberDTO,
  IFindAllByEmailsDTO,
  IFindByDiscordUserIdOrEmailDTO,
} from '@/modules/members/dtos';

export interface UpdateColabCycleStateInput {
  memberId: string;
  expectedMonthlyResetAt?: Date | null;
  expectedMonthlyCycleAnchorAt?: Date | null;
  expectedLastNotifiedTxId?: string | null;
  expectedLastNotifiedCycleAt?: Date | null;
  data: {
    monthlyBoostUsed?: boolean;
    monthlyMissionUsed?: boolean;
    monthlyResetAt?: Date | null;
    monthlyCycleAnchorAt?: Date | null;
    colabLastNotifiedTxId?: string | null;
    colabLastNotifiedCycleAt?: Date | null;
  };
}

export interface IMembersRepository {
  create(data: ICreateMemberDTO): Promise<Member>;
  save(data: Member): Promise<Member>;
  findById(id: string): Promise<Member | null>;

  findByDiscordUserId(discordUserId: string): Promise<Member | null>;
  findByDiscordUserIdOrEmail({
    discordUserId,
    email,
  }: IFindByDiscordUserIdOrEmailDTO): Promise<Member | null>;
  findAllByEmails({ emails }: IFindAllByEmailsDTO): Promise<Member[]>;
  findAllWithVerificationDisabled(): Promise<Member[]>;

  consumeMonthlyBenefit(memberId: string, benefit: 'boost' | 'mission'): Promise<boolean>;
  consumeReserveToken(
    memberId: string,
    tokenType: 'boost' | 'missão' | 'superboost',
  ): Promise<boolean>;
  updateColabCycleState(input: UpdateColabCycleStateInput): Promise<boolean>;
}

import { container } from 'tsyringe';
import { EmbedBuilder } from 'discord.js';
import { SlashCommandBuilder } from '@discordjs/builders';

import { IDiscordCommand } from '@/modules/discord/types';
import { Colors } from '@/config/discord';
import { ShowMemberByDiscordUserIdUseCase } from '@/modules/members/useCases/ShowMemberByDiscordUserIdUseCase';
import { ShowAllActiveTransactionsByEmailUseCase } from '@/modules/transactions/useCases/ShowAllActiveTransactionsByEmailUseCase';
import { Member } from '@/modules/members/entities/Member';
import {
  EffectiveColabState,
  resolveEffectiveColabState,
} from '@/modules/members/utils/colabBenefits';
import { thumbnails } from '@/config/bonfire';
import { nowInBrazil } from '@/shared/util/dateTime';

function formatTokenCount(count: number): string {
  return `${count} ${count === 1 ? 'token' : 'tokens'}`;
}

function formatTokenLine({
  emoji,
  label,
  reserveCount,
  eligibleForMonthly,
  monthlyUsed,
}: {
  emoji: string;
  label: string;
  reserveCount: number;
  eligibleForMonthly: boolean;
  monthlyUsed: boolean;
}): string {
  const base = `${emoji} **${label}**: ${formatTokenCount(reserveCount)}`;
  if (!eligibleForMonthly) {
    return base;
  }
  return monthlyUsed
    ? `${base} — uso mensal já utilizado`
    : `${base} + 1 uso gratuito mensal`;
}

export function buildTokenInfoEmbed(
  member: Member,
  colabState: EffectiveColabState,
): EmbedBuilder {
  const embedMessageData = [
    formatTokenLine({
      emoji: '💥',
      label: 'Boost',
      reserveCount: member.tokenXpBoost,
      eligibleForMonthly: colabState.hasActiveColab && colabState.eligibility.boost,
      monthlyUsed: colabState.effectiveMonthlyBoostUsed,
    }),
    formatTokenLine({
      emoji: '⚔️',
      label: 'Aventura',
      reserveCount: member.tokenMission,
      eligibleForMonthly: colabState.hasActiveColab && colabState.eligibility.mission,
      monthlyUsed: colabState.effectiveMonthlyMissionUsed,
    }),
    formatTokenLine({
      emoji: '🚀',
      label: 'Superboost',
      reserveCount: member.tokenSuperboost,
      eligibleForMonthly: false,
      monthlyUsed: false,
    }),
  ];

  return new EmbedBuilder()
    .setThumbnail(thumbnails.diamond)
    .setColor(Colors.green500)
    .setTitle('💎 **SEUS TOKENS**')
    .setDescription(embedMessageData.join('\n'))
    .setTimestamp();
}

const commandData = new SlashCommandBuilder()
  .setName('token-info')
  .setDescription('👑 Exibe seus tokens disponíveis');

const command: IDiscordCommand = {
  commandData,
  cooldown: 3 * 1000,
  async execute(bot, interaction) {
    try {
      const { user } = interaction;
      await interaction.deferReply({ ephemeral: true });

      const showMemberByDiscordUserIdUseCase = container.resolve(ShowMemberByDiscordUserIdUseCase);
      const member = await showMemberByDiscordUserIdUseCase.execute({ discordUserId: user.id });

      if (!member) {
        await interaction.editReply({ content: 'Você não possui nenhum token' });
        return;
      }

      const showAllActiveTransactionsByEmailUseCase = container.resolve(
        ShowAllActiveTransactionsByEmailUseCase,
      );
      const activeTransactions = await showAllActiveTransactionsByEmailUseCase.execute({
        email: member.email,
      });

      const colabState = resolveEffectiveColabState(member, activeTransactions, nowInBrazil());
      const embedMessage = buildTokenInfoEmbed(member, colabState);

      await interaction.editReply({ embeds: [embedMessage] });
    } catch (error) {
      bot.logger.log('error', `Erro no comando ${commandData.name}`, error);

      await interaction.editReply({ content: 'Erro ao tentar consultar os tokens' });
    }
  },
};

export default command;

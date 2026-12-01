import { container } from 'tsyringe';
import { EmbedBuilder } from 'discord.js';
import { SlashCommandBuilder } from '@discordjs/builders';

import { IDiscordCommand } from '@/modules/discord/types';
import { Colors } from '@/config/discord';
import { ShowMemberByDiscordUserIdUseCase } from '@/modules/members/useCases/ShowMemberByDiscordUserIdUseCase';
import { ShowAllActiveTransactionsByEmailUseCase } from '@/modules/transactions/useCases/ShowAllActiveTransactionsByEmailUseCase';
import { Member } from '@/modules/members/entities/Member';
import { Transaction } from '@/modules/transactions/entities/Transaction';
import { bonfireRoles, colabTierBenefits, thumbnails } from '@/config/bonfire';
import {
  resolveEffectiveColabState,
  toDiscordUnixSeconds,
} from '@/modules/members/utils/colabBenefits';
import {
  formatMonthlyBenefitAvailability,
  formatNextResetDisplay,
} from '@/modules/discord/commands/bonfire/subscription/colabNotificationEmbeds';
import { nowInBrazil } from '@/shared/util/dateTime';

export function buildColabStatusEmbed(
  member: Member,
  transactions: Transaction[],
  now: Date = nowInBrazil(),
): EmbedBuilder {
  const colabState = resolveEffectiveColabState(member, transactions, now);

  const tierName = colabState.highestTier
    ? colabTierBenefits[colabState.highestTier].displayName
    : colabState.parsedLatestPlan?.displayName ||
      colabState.latestTransaction?.subscriptionPlan ||
      '-';
  const periodLabel = colabState.parsedLatestPlan?.periodLabel;
  const planDisplay = periodLabel ? `${tierName} — ${periodLabel}` : tierName;

  const statusDisplay =
    colabState.activeColabTransactions.length > 1
      ? 'Ativa (com renovação estendida)'
      : 'Ativa';

  const expUnix = colabState.effectiveExpiration
    ? toDiscordUnixSeconds(colabState.effectiveExpiration)
    : null;

  const expirationDateDisplay = expUnix ? `<t:${expUnix}:F>` : '-';
  const remainingTimeDisplay = expUnix ? `<t:${expUnix}:R>` : '-';
  const nextResetDisplay = formatNextResetDisplay(colabState);

  const boostAvailability = formatMonthlyBenefitAvailability(
    colabState.eligibility.boost,
    colabState.effectiveMonthlyBoostUsed,
  );
  const missionAvailability = formatMonthlyBenefitAvailability(
    colabState.eligibility.mission,
    colabState.effectiveMonthlyMissionUsed,
  );

  return new EmbedBuilder()
    .setThumbnail(thumbnails.crown)
    .setColor(Colors.green500)
    .setTitle('👑 COLABORAÇÃO ATIVA')
    .addFields(
      { name: 'Plano contratado', value: planDisplay, inline: true },
      { name: 'Estado da assinatura', value: statusDisplay, inline: true },
      { name: 'Data de vencimento do Colab', value: expirationDateDisplay, inline: false },
      { name: 'Tempo restante até o vencimento', value: remainingTimeDisplay, inline: true },
      { name: 'Próximo reset dos usos mensais', value: nextResetDisplay, inline: false },
      { name: '💥 Boost mensal', value: boostAvailability, inline: true },
      { name: '⚔️ Aventura mensal', value: missionAvailability, inline: true },
    )
    .setTimestamp();
}

const commandData = new SlashCommandBuilder()
  .setName('colab')
  .setDescription('Exibe suas colaborações com tempo ativo');

const command: IDiscordCommand = {
  commandData,
  cooldown: 3 * 1000,
  async execute(bot, interaction) {
    try {
      const { user } = interaction;
      await interaction.deferReply({ ephemeral: true });

      const memberRoles = (interaction.member?.roles as any)?.cache;
      const hasAdminRole = memberRoles?.some(
        (role: any) => role.name === bonfireRoles.adminRoleName,
      );
      const hasModeratorRole = memberRoles?.some(
        (role: any) => role.name === bonfireRoles.moderatorRoleName,
      );

      if (hasAdminRole || hasModeratorRole) {
        const benefitType = hasAdminRole ? 'administração' : 'moderação';
        const embedMessage = new EmbedBuilder()
          .setThumbnail(thumbnails.crown)
          .setColor(Colors.green500)
          .setTitle('COLABORAÇÕES ATIVAS')
          .addFields(
            { name: 'Tipo Colaboração', value: '\u200B', inline: true },
            { name: 'Data Pagamento', value: '\u200B', inline: true },
            { name: 'Data Expiração', value: '\u200B', inline: true },
            {
              name: '\u200B',
              value: `Duque exclusivo de ${benefitType} (equivalente ao plano de R$39,90)`,
              inline: true,
            },
            { name: '\u200B', value: `Benefício de ${benefitType}`, inline: true },
            { name: '\u200B', value: 'Vitalício enquanto mantiver o cargo', inline: true },
          )
          .setTimestamp();

        await interaction.editReply({ embeds: [embedMessage] });
        return;
      }

      const showMemberByDiscordUserIdUseCase = container.resolve(ShowMemberByDiscordUserIdUseCase);
      const member = await showMemberByDiscordUserIdUseCase.execute({ discordUserId: user.id });

      if (!member) {
        await interaction.editReply({ content: 'Você não possui nenhuma colaboração' });
        return;
      }

      const showAllActiveTransactionsByEmailUseCase = container.resolve(
        ShowAllActiveTransactionsByEmailUseCase,
      );
      const transactions = await showAllActiveTransactionsByEmailUseCase.execute({
        email: member.email,
      });

      if (transactions.length === 0) {
        await interaction.editReply({ content: 'Você não possui nenhuma colaboração ativa' });
        return;
      }

      const embedMessage = buildColabStatusEmbed(member, transactions, nowInBrazil());

      await interaction.editReply({ embeds: [embedMessage] });
    } catch (error) {
      bot.logger.log('error', `Erro no comando ${commandData.name}`, error);

      await interaction.editReply({ content: 'Erro ao tentar consultar as colaborações' });
    }
  },
};

export default command;

import { ColorResolvable, EmbedBuilder } from 'discord.js';

import { colabTierBenefits, thumbnails } from '@/config/bonfire';
import { Colors } from '@/config/discord';
import { Member } from '@/modules/members/entities/Member';
import { ColabNotificationEvent } from '@/modules/members/useCases/SyncMemberColabCycleUseCase';
import {
  EffectiveColabState,
  toDiscordUnixSeconds,
} from '@/modules/members/utils/colabBenefits';

export function formatMonthlyBenefitAvailability(
  eligible: boolean,
  used: boolean,
  unavailableLabel = 'Não incluído neste plano',
): string {
  if (!eligible) {
    return unavailableLabel;
  }
  return used ? 'Já utilizado neste ciclo' : 'Disponível (1 uso gratuito neste ciclo)';
}

export function formatNextResetDisplay(colabState: EffectiveColabState): string {
  if (!colabState.eligibility.boost && !colabState.eligibility.mission) {
    return 'Não aplicável ao plano atual';
  }

  if (colabState.hasNextResetBeforeExpiration && colabState.nextResetAt) {
    const resetUnix = toDiscordUnixSeconds(colabState.nextResetAt);
    return `<t:${resetUnix}:F> (<t:${resetUnix}:R>)`;
  }

  if (colabState.effectiveExpiration) {
    const expUnix = toDiscordUnixSeconds(colabState.effectiveExpiration);
    return `Último ciclo da assinatura vigente (expira em <t:${expUnix}:F>)`;
  }

  return 'Não aplicável';
}

export function buildColabNotificationEmbed({
  event,
  member,
  colabState,
}: {
  event: ColabNotificationEvent;
  member: Member;
  colabState: EffectiveColabState;
}): EmbedBuilder {
  const tierName = colabState.highestTier
    ? colabTierBenefits[colabState.highestTier].displayName
    : colabState.parsedLatestPlan?.displayName || 'Colaborador';
  const durationLabel = colabState.parsedLatestPlan?.periodLabel || 'Mensal';

  const expirationUnix = colabState.effectiveExpiration
    ? toDiscordUnixSeconds(colabState.effectiveExpiration)
    : null;
  const expirationDisplay = expirationUnix
    ? `<t:${expirationUnix}:F> (<t:${expirationUnix}:R>)`
    : '-';

  const nextResetDisplay = formatNextResetDisplay(colabState);

  const boostStatus = formatMonthlyBenefitAvailability(
    colabState.eligibility.boost,
    colabState.effectiveMonthlyBoostUsed,
  );
  const missionStatus = formatMonthlyBenefitAvailability(
    colabState.eligibility.mission,
    colabState.effectiveMonthlyMissionUsed,
  );

  let title: string;
  let intro: string;
  let color: ColorResolvable;

  if (event === 'activation') {
    title = '👑 Bem-vindo(a) ao Colab Bonfire Tales!';
    intro =
      'Sua primeira ativação como colaborador foi confirmada! Seus benefícios mensais do ciclo vigente já estão liberados.';
    color = Colors.green500;
  } else if (event === 'renewal') {
    title = '🔄 Assinatura Colab Renovada!';
    intro =
      'Sua renovação de colaborador foi processada! Se você renovou antecipadamente, a validade foi estendida mantendo o ciclo mensal atual sem duplicar usos.';
    color = Colors.green500;
  } else {
    title = '🗓️ Novo Ciclo Mensal de Benefícios Colab!';
    intro =
      'Um novo ciclo mensal da sua assinatura começou e seus usos gratuitos mensais elegíveis foram restaurados.';
    color = '#3b82f6';
  }

  const reserveSummary = [
    `💥 Boost: **${member.tokenXpBoost}**`,
    `⚔️ Aventura: **${member.tokenMission}**`,
    `🚀 Superboost: **${member.tokenSuperboost}**`,
  ].join(' | ');

  return new EmbedBuilder()
    .setThumbnail(thumbnails.crown)
    .setColor(color)
    .setTitle(title)
    .setDescription(intro)
    .addFields(
      { name: 'Plano contratado', value: tierName, inline: true },
      { name: 'Duração da assinatura', value: durationLabel, inline: true },
      { name: 'Data de vencimento', value: expirationDisplay, inline: false },
      { name: 'Próximo reset dos benefícios', value: nextResetDisplay, inline: false },
      {
        name: 'Usos gratuitos disponíveis no ciclo',
        value: [`💥 **Boost mensal:** ${boostStatus}`, `⚔️ **Aventura mensal:** ${missionStatus}`].join(
          '\n',
        ),
        inline: false,
      },
      {
        name: 'Tokens em reserva',
        value: `Seus tokens em reserva permanecem intactos.\n${reserveSummary}`,
        inline: false,
      },
    )
    .setTimestamp();
}

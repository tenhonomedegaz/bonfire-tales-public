import { container } from 'tsyringe';
import ptBR, { format } from 'date-fns';
import { EmbedBuilder } from 'discord.js';
import { SlashCommandBuilder } from '@discordjs/builders';

import { IDiscordCommand } from '@/modules/discord/types';
import { bonfireTokens, bonfireChannels, thumbnails } from '@/config/bonfire';
import {
  UseMemberTokenResult,
  UseMemberTokenUseCase,
} from '@/modules/members/useCases/UseMemberTokenUseCase';
import { nowInBrazil } from '@/shared/util/dateTime';

function tokenDisplayName(tokenType: UseMemberTokenResult['tokenType']): string {
  if (tokenType === 'boost') return 'Boost';
  if (tokenType === 'missão') return 'Aventura (Missão Especial)';
  return 'Superboost';
}

export function buildUseTokenEmbed(
  result: UseMemberTokenResult,
  discordUserId: string,
): EmbedBuilder {
  const { member, source, tokenType, hasActiveColab, monthlyEligibility } = result;
  const originText =
    source === 'monthly'
      ? '**Benefício gratuito mensal do Colab** (nenhum token da reserva foi descontado)'
      : '**Token da reserva** (1 unidade descontada da reserva)';

  const embedMessageData = [
    `<@${discordUserId}> utilizou **${tokenDisplayName(tokenType)}**`,
    `**Origem do consumo:** ${originText}`,
    '',
    '**Tokens em reserva:**',
    `💥 **Boost**: ${member.tokenXpBoost}`,
    `⚔️ **Aventura**: ${member.tokenMission}`,
    `🚀 **Superboost**: ${member.tokenSuperboost}`,
  ];

  if (hasActiveColab && (monthlyEligibility.boost || monthlyEligibility.mission)) {
    embedMessageData.push('', '**Usos gratuitos mensais restantes neste ciclo:**');
    if (monthlyEligibility.boost) {
      embedMessageData.push(
        `💥 **Boost mensal**: ${member.monthlyBoostUsed ? 'Já utilizado neste ciclo' : 'Disponível (1 uso)'}`,
      );
    }
    if (monthlyEligibility.mission) {
      embedMessageData.push(
        `⚔️ **Aventura mensal**: ${member.monthlyMissionUsed ? 'Já utilizado neste ciclo' : 'Disponível (1 uso)'}`,
      );
    }
  }

  return new EmbedBuilder()
    .setThumbnail(thumbnails.tokenStar)
    .setColor('Random')
    .setTitle('⚔️💥🚀 **TOKEN UTILIZADO**')
    .setDescription(embedMessageData.join('\n'))
    .setTimestamp();
}

const commandData = new SlashCommandBuilder()
  .setName('token-usar')
  .setDescription('👑 Usa o tipo de token especificado')
  .addStringOption((option) => {
    option.setName('tipo-token').setDescription('Selecione o tipo do token').setRequired(true);

    option.addChoices(
      ...bonfireTokens.map((token) => {
        return {
          name: token.name,
          value: token.id,
        };
      }),
    );

    return option;
  });

const command: IDiscordCommand = {
  commandData,
  cooldown: 3 * 1000,
  async execute(bot, interaction) {
    try {
      const { user } = interaction;
      await interaction.reply({ content: 'Usando Token', ephemeral: true });

      const tokenType = interaction.options.getString('tipo-token', true);

      const logChannel = interaction.guild?.channels.cache.find(
        (channel) => channel.name === bonfireChannels.logChannelName,
      );

      if (!logChannel || !logChannel.isTextBased()) {
        await interaction.editReply({
          content: `Canal \`${bonfireChannels.logChannelName}\` inválido`,
        });
        return;
      }

      try {
        const useMemberTokenUseCase = container.resolve(UseMemberTokenUseCase);
        const result = await useMemberTokenUseCase.execute({
          discordUserId: user.id,
          tokenType,
        });

        const formatedUseDate = format(nowInBrazil(), 'dd/MM/yyyy HH:mm:ss', {
          locale: ptBR,
        });
        const sourceLabel =
          result.source === 'monthly' ? 'benefício gratuito mensal' : 'token da reserva';

        await logChannel.send(
          `<@${user.id}> utilizou \`${tokenType}\` (${sourceLabel}) - ${formatedUseDate}`,
        );

        const embedMessage = buildUseTokenEmbed(result, user.id);

        await interaction.followUp({ embeds: [embedMessage], ephemeral: false });
      } catch (error: any) {
        await interaction.editReply({
          content: `Erro ao tentar utilizar o token:\n${error?.message || error}`,
        });
      }
    } catch (error) {
      bot.logger.log('error', `Erro no comando ${commandData.name}`, error);
    }
  },
};

export default command;

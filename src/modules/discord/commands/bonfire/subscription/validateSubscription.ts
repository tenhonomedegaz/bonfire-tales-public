import { container } from 'tsyringe';
import { SlashCommandBuilder } from '@discordjs/builders';

import { ChannelTypes, IDiscordCommand } from '@/modules/discord/types';
import { bonfireRoles } from '@/config/bonfire';
import { isValidEmail } from '@/shared/util/validators';
import { ShowAllActiveTransactionsByEmailUseCase } from '@/modules/transactions/useCases/ShowAllActiveTransactionsByEmailUseCase';
import { ShowMemberByDiscordUserIdOrEmailUseCase } from '@/modules/members/useCases/ShowMemberByDiscordUserIdOrEmailUseCase';
import { CreateMemberUseCase } from '@/modules/members/useCases/CreateMemberUseCase';
import { SyncMemberColabCycleUseCase } from '@/modules/members/useCases/SyncMemberColabCycleUseCase';
import { createSubscriptionInfoEmbedMessages } from './subscriptionEmbeds';
import { buildTokenInfoEmbed } from './showTokens';
import { buildColabNotificationEmbed } from './colabNotificationEmbeds';

const commandData = new SlashCommandBuilder()
  .setName('colab-liberar')
  .setDescription(
    `👑 Libera o cargo de ${bonfireRoles.subscriberRoleName} com vantagens exclusívas`,
  )
  .addStringOption((option) => option.setName('email').setDescription('Email').setRequired(true));

const command: IDiscordCommand = {
  commandData,
  allowedChannelTypes: [ChannelTypes.TEXT],
  cooldown: 3 * 1000,
  async execute(bot, interaction) {
    try {
      const { user, guild } = interaction;
      await interaction.deferReply({ ephemeral: true });
      const email = interaction.options.getString('email', true).toLowerCase();

      if (!guild) {
        await interaction.editReply({ content: `Não foi possível detectar o servidor do discord` });
        return;
      }

      if (!isValidEmail(email)) {
        await interaction.editReply({ content: `o email \`${email}\` é inválido` });
        return;
      }

      const guildRoles = await guild.roles.fetch();
      const subscriberRole = guildRoles.find(
        (role) => role.name === bonfireRoles.subscriberRoleName,
      );

      if (!subscriberRole) {
        await interaction.editReply({
          content: `Ocorreu um erro ao tentar validar os benefícios para o email \`${email}\`, por favor verifique se o email está correto.\nSe o problema persistir contate um adiministrador`,
        });
        return;
      }

      try {
        await interaction.editReply({
          content: `aguarde um momento enquanto valido sua assinatura`,
        });

        const showAllActiveTransactionsByEmailUseCase = container.resolve(
          ShowAllActiveTransactionsByEmailUseCase,
        );
        const transactions = await showAllActiveTransactionsByEmailUseCase.execute({
          email,
        });

        if (transactions.length === 0) {
          const subscriptionEmbeds = createSubscriptionInfoEmbedMessages({
            discordUserId: user.id,
            discordUsername: user.tag,
          });

          const message = [
            `Olá aventureiro!!`,
            `Chegou para colocar lenha na 🔥🔥 fogueira 🔥🔥?`,
            ``,
            `Verifiquei aqui e o e-mail \`${email}\` ainda não possui uma assinatura válida, se você fez o pagamento a pouco tempo para colaborar com o servidor aguarde alguns instantes e tente novamente para fazer a liberação.`,
            `Caso esteja aqui para ajudar pela primeira vez, olhe nosso plano de colaborador para doação.`,
            `Lembramos que o uso do servidor é totalmente gratuito e o dinheiro investido é para a manutenção do próprio, agradecemos imensamente o apoio.`,
          ];

          await interaction.followUp({
            content: message.join('\n'),
            embeds: subscriptionEmbeds,
            ephemeral: true,
          });

          return;
        }

        const showMemberByDiscordUserIdOrEmailUseCase = container.resolve(
          ShowMemberByDiscordUserIdOrEmailUseCase,
        );
        const existingMember = await showMemberByDiscordUserIdOrEmailUseCase.execute({
          email,
          discordUserId: user.id,
        });

        let targetMember = existingMember;

        if (!targetMember) {
          const createMemberUseCase = container.resolve(CreateMemberUseCase);
          targetMember = await createMemberUseCase.execute({
            discordUserId: user.id,
            discordUserTag: user.tag,
            email,
            tokenMission: 0,
            tokenXpBoost: 0,
            tokenSuperboost: 0,
            isModerator: false,
          });
        } else if (targetMember.discordUserId !== user.id || targetMember.email !== email) {
          // user registred but not the owner
          await interaction.followUp({
            content: `O seu usuário do discord já está associado a outro email ou o email \`${email}\` está associado a outro usuário`,
            ephemeral: true,
          });
          return;
        }

        const discordMember = await interaction.guild?.members.fetch(user.id);
        await discordMember?.roles.add(subscriberRole);

        const syncMemberColabCycle = container.resolve(SyncMemberColabCycleUseCase);
        const syncResult = await syncMemberColabCycle.execute(targetMember);

        if (syncResult.notificationEvent && discordMember) {
          try {
            const notificationEmbed = buildColabNotificationEmbed({
              event: syncResult.notificationEvent,
              member: syncResult.member,
              colabState: syncResult.colabState,
            });
            await discordMember.send({ embeds: [notificationEmbed] });
          } catch (dmError) {
            bot.logger?.log(
              'warn',
              `Não foi possível enviar DM (${syncResult.notificationEvent}) em /colab-liberar para ${user.id}`,
              dmError,
            );
          }
        }

        await interaction.followUp({
          content: `Parabéns você agora é um colaborador do servidor Bonfire Tales, obrigado por ter colocado lenha na 🔥fogueira🔥.
Você agora tem acesso a uma fila preferencial para colaboradores.
Caso tenha optado por ser um colaborador de nível Marquês/Marquesa ou Duque/Duquesa, seus usos gratuitos mensais do ciclo vigente foram liberados conforme o seu plano.`,
          ephemeral: true,
        });

        const embedMessage = buildTokenInfoEmbed(syncResult.member, syncResult.colabState);
        await interaction.followUp({ embeds: [embedMessage], ephemeral: true });

        await interaction.followUp({
          content: `
*Usos/Tokens para missões especiais servem para fazer uma missão agendada com um mestre do jeito que preferir, caso seja um mestre você pode utilizá-la para mestrar para jogadores que escolher; você também pode utilizar esse benefício para ganhar uma aventura e uma recompensa caso deseje.
*Usos/Tokens de boost servem para dobrar a aventura e recompensa da última missão que você jogou. (Mínimo de 1 por missão.)

Para utilizar seus benefícios avise o mestre e utilize o comando \`/token-usar\` no chat da missão em que foi utilizado o boost ou a missão especial.
`,
          ephemeral: true,
        });
      } catch (error) {
        bot.logger?.log('error', `Erro ao tentar validar membro ${user.id} - ${email}`, error);

        await interaction.followUp({
          content: `Ocorreu um erro ao tentar validar os benefícios para o email \`${email}\`, por favor verifique se o email está correto.\nSe o problema persistir contate um adiministrador`,
          ephemeral: true,
        });
      }
    } catch (error) {
      bot.logger.log('error', `Erro no comando ${commandData.name}`, error);
    }
  },
};

export default command;

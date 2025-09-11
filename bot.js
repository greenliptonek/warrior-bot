// ===== Warrior Bot – czysta wersja z funkcjami: menu, verify, survey, giveaway, boost =====

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  Partials,
  PermissionsBitField,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
} from 'discord.js';
import fs from 'fs';

// ---- ENV ----
const TOKEN   = process.env.DISCORD_TOKEN;
const GUILDID = process.env.GUILD_ID;
if (!TOKEN || !GUILDID) {
  console.error('❌ Brak DISCORD_TOKEN lub GUILD_ID w .env');
  process.exit(1);
}

// ---- KOLOR ----
const BRAND = 0x7b00f7;

// ---- PLIKOWA BAZA ----
const DATA_DIR = 'data';
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
function load(name, def) {
  try { return JSON.parse(fs.readFileSync(`${DATA_DIR}/${name}`, 'utf8')); }
  catch (_) { return def; }
}
function save(name, obj) {
  fs.writeFileSync(`${DATA_DIR}/${name}`, JSON.stringify(obj, null, 2));
}

// ---- KONFIGURACJA (JEDNA deklaracja) ----
let CONFIG = load('config.json', {
  catalog:   { menus: {} },                   // spis rzeczy (select)
  verify:    { messages: {} },                // weryfikacja (przycisk)
  surveys:   { byMsg: {} },                   // ankiety
  giveaways: { byMsg: {} },                   // konkursy
  boost:     { channelId: null, image: null },// powiadomienia o boostach
  discounts: { cooldowns: {} },               // losowanie zniżek (24h)
  legit:     { channels: {} },                // LEGITCHECK
  poll:      { messages: {} },                // reakcje ✅/❌
  roles:     { panels: {} }                   // wybór ról (przyciski)
});
CONFIG.catalog   ??= { menus: {} };
CONFIG.verify    ??= { messages: {} };
CONFIG.surveys   ??= { byMsg: {} };
CONFIG.giveaways ??= { byMsg: {} };
CONFIG.boost     ??= { channelId: null, image: null };
CONFIG.discounts ??= { cooldowns: {} };
CONFIG.legit     ??= { channels: {} };
CONFIG.poll      ??= { messages: {} };
CONFIG.roles     ??= { panels: {} };
save('config.json', CONFIG);
const LEGIT_LOCKS = new Map(); // channelId -> true (blokada na ~2s)
// Throttle dla LEGITCHECK (żeby nie spamować rename przy wielu wiadomościach naraz)

// ---- KLIENT ----
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,   // <— NOWE
    GatewayIntentBits.GuildMessageReactions,
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction],
});

// ---- KOMENDY ----
const commands = [
  new SlashCommandBuilder()
    .setName('setup-menu').setDescription('Spis rzeczy z wyborem (admin).')
    .addChannelOption(o => o.setName('kanal').setDescription('Kanał').setRequired(true))
    .addStringOption(o => o.setName('tytul').setDescription('Tytuł').setRequired(true))
    .addStringOption(o => o.setName('wstep').setDescription('Opis u góry').setRequired(true))
    .addStringOption(o => o.setName('op1').setDescription('Opcja 1: "Label | opis"').setRequired(true))
    .addStringOption(o => o.setName('op2').setDescription('Opcja 2: "Label | opis"').setRequired(true))
    .addStringOption(o => o.setName('op3').setDescription('Opcja 3: "Label | opis"').setRequired(false))
    .addStringOption(o => o.setName('op4').setDescription('Opcja 4: "Label | opis"').setRequired(false))
    .addStringOption(o => o.setName('op5').setDescription('Opcja 5: "Label | opis"').setRequired(false)),

  new SlashCommandBuilder()
    .setName('setup-verify').setDescription('Weryfikacja: zabiera rolę A i nadaje rolę B (admin).')
    .addChannelOption(o => o.setName('kanal').setDescription('Kanał docelowy').setRequired(true))
    .addRoleOption(o => o.setName('zabierz_role').setDescription('Rola do zabrania').setRequired(true))
    .addRoleOption(o => o.setName('nadaj_role').setDescription('Rola do nadania').setRequired(true))
    .addStringOption(o => o.setName('tytul').setDescription('Tytuł embedu').setRequired(true))
    .addStringOption(o => o.setName('opis').setDescription('Opis / instrukcja').setRequired(true))
    .addStringOption(o => o.setName('przycisk').setDescription('Etykieta przycisku').setRequired(false)),

  new SlashCommandBuilder()
    .setName('setup-survey').setDescription('Ładna ankieta TAK/NIE (admin).')
    .addChannelOption(o => o.setName('kanal').setDescription('Kanał').setRequired(true))
    .addStringOption(o => o.setName('tytul').setDescription('Tytuł').setRequired(true))
    .addStringOption(o => o.setName('pytanie').setDescription('Pytanie / treść').setRequired(true)),

  new SlashCommandBuilder()
    .setName('giveaway-start').setDescription('Konkurs po reakcji (admin).')
    .addChannelOption(o => o.setName('kanal').setDescription('Kanał').setRequired(true))
    .addStringOption(o => o.setName('tytul').setDescription('Tytuł').setRequired(true))
    .addStringOption(o => o.setName('opis').setDescription('Opis').setRequired(true))
    .addIntegerOption(o => o.setName('zwyciezcy').setDescription('Liczba zwycięzców').setRequired(true))
    .addIntegerOption(o => o.setName('czas_min').setDescription('Czas trwania (minuty)').setRequired(true))
    .addStringOption(o => o.setName('emoji').setDescription('Emoji reakcji, np. 🎉').setRequired(false)),

  new SlashCommandBuilder()
    .setName('setup-boost').setDescription('Ustaw kanał powiadomień o boostach (admin).')
    .addChannelOption(o => o.setName('kanal').setDescription('Kanał docelowy').setRequired(true))
    .addStringOption(o => o.setName('obraz_url').setDescription('Obraz (opcjonalnie)').setRequired(false)),

  new SlashCommandBuilder()
    .setName('menu-item').setDescription('Dodaj/edytuj szczegóły pozycji w menu (admin).')
    .addStringOption(o => o.setName('wiadomosc').setDescription('Link do wiadomości z menu lub ID').setRequired(true))
    .addStringOption(o => o.setName('opcja').setDescription('Dokładna etykieta z menu (np. PRODUKTY DISCORD)').setRequired(true))
    .addStringOption(o => o.setName('opis').setDescription('Opis (może być wielolinijkowy)').setRequired(true))
    .addStringOption(o => o.setName('cena').setDescription('Np. 39.99 zł').setRequired(false))
    .addStringOption(o => o.setName('obraz_url').setDescription('URL obrazka').setRequired(false))
    .addStringOption(o => o.setName('link').setDescription('Link do zakupu / kontaktu').setRequired(false)),
  // --- ZNIŻKI ---
  new SlashCommandBuilder()
    .setName('setup-discount').setDescription('Wyślij panel losowania zniżki (admin).')
    .addChannelOption(o => o.setName('kanal').setDescription('Kanał panelu').setRequired(true))
    .addStringOption(o => o.setName('tytul').setDescription('Tytuł embedu').setRequired(true))
    .addStringOption(o => o.setName('opis').setDescription('Opis / zasady').setRequired(true))
    .addStringOption(o => o.setName('obraz_url').setDescription('Obraz URL (opcjonalnie)').setRequired(false)),

  // --- LEGITCHECK ---
  new SlashCommandBuilder()
    .setName('setup-legit').setDescription('Skonfiguruj kanał LEGITCHECK (admin).')
    .addChannelOption(o => o.setName('kanal').setDescription('Kanał').setRequired(true))
    .addStringOption(o => o.setName('baza_nazwy').setDescription('np. legitcheck').setRequired(true))
    .addStringOption(o => o.setName('pomoc').setDescription('Instrukcja jak pisać +rep').setRequired(true)),

  // --- REAKCJE ✅/❌ ---
  new SlashCommandBuilder()
    .setName('setup-poll').setDescription('Wyślij wiadomość z reakcjami ✅/❌ (admin).')
    .addChannelOption(o => o.setName('kanal').setDescription('Kanał').setRequired(true))
    .addStringOption(o => o.setName('tytul').setDescription('Tytuł').setRequired(true))
    .addStringOption(o => o.setName('opis').setDescription('Opis / instrukcja').setRequired(true)),

  // --- WYBÓR RÓL (PRZYCISKI) ---
  new SlashCommandBuilder()
    .setName('setup-roles').setDescription('Panel wyboru ról (admin).')
    .addChannelOption(o => o.setName('kanal').setDescription('Kanał panelu').setRequired(true))
    .addRoleOption(o => o.setName('rola1').setDescription('Rola 1').setRequired(true))
    .addRoleOption(o => o.setName('rola2').setDescription('Rola 2').setRequired(false))
    .addRoleOption(o => o.setName('rola3').setDescription('Rola 3').setRequired(false))
    .addRoleOption(o => o.setName('rola4').setDescription('Rola 4').setRequired(false))
    .addRoleOption(o => o.setName('rola5').setDescription('Rola 5').setRequired(false)),

].map(c => c.toJSON());

// ---- READY ----
client.once(Events.ClientReady, async () => {
  console.log(`✅ Zalogowano jako ${client.user.tag}`);
  try {
    const g = await client.guilds.fetch(GUILDID);
    await g.commands.set(commands);
    console.log('✅ Zarejestrowano komendy (guild).');
  } catch (e) {
    console.error('❌ Rejestracja komend:', e);
  }

  // wznowienie timerów giveaway po restarcie
  const resume = CONFIG.giveaways?.byMsg ?? {};
  for (const id of Object.keys(resume)) scheduleGiveawayFinish(id);
});

// ---- POMOCNICZE ----
function surveyEmbed(title, question, yes = 0, no = 0, author) {
  const sum = yes + no || 1;
  const pY = Math.round((yes / sum) * 100);
  const pN = 100 - pY;
  return new EmbedBuilder()
    .setTitle(title)
    .setDescription(`**Twórcą ankiety był:** ${author}\n\n${question}`)
    .addFields({ name: 'Wyniki', value: `• ✅ Za: **${yes}** (${pY}%)\n• ❌ Przeciw: **${no}** (${pN}%)` })
    .setColor(BRAND);
}

// ---- HANDLERY KOMEND ----
async function cmdSetupMenu(inter) {
  if (!inter.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild))
    return inter.reply({ content: 'Tylko administracja.', ephemeral: true });

  const ch = inter.options.getChannel('kanal', true);
  const title = inter.options.getString('tytul', true);
  const intro = inter.options.getString('wstep', true);

  const raws = ['op1','op2','op3','op4','op5'].map(k => inter.options.getString(k)).filter(Boolean);
  const items = raws.map((s, i) => {
    const [label, desc=''] = s.split('|').map(x => x.trim());
    return { label: (label||`Opcja ${i+1}`).slice(0, 100), desc: (desc||'—').slice(0, 100) };
  });

  const e = new EmbedBuilder().setTitle(title).setDescription(intro).setColor(BRAND);
  const menu = new StringSelectMenuBuilder()
    .setCustomId('catalog:main')
    .setPlaceholder('Wybierz kategorię…')
    .addOptions(items.map(o => new StringSelectMenuOptionBuilder().setLabel(o.label).setDescription(o.desc).setValue(o.label)));
  const row = new ActionRowBuilder().addComponents(menu);

  const msg = await ch.send({ embeds: [e], components: [row] });
CONFIG.catalog.menus[msg.id] = { channelId: ch.id, title, items, details: {} };
  save('config.json', CONFIG);

  return inter.reply({ content: `Menu wysłane do ${ch}.`, ephemeral: true });
}

async function cmdSetupVerify(inter) {
  if (!inter.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild))
    return inter.reply({ content: 'Tylko administracja.', ephemeral: true });

  const ch = inter.options.getChannel('kanal', true);
  const take = inter.options.getRole('zabierz_role', true);
  const give = inter.options.getRole('nadaj_role', true);
  const title = inter.options.getString('tytul', true);
  const desc  = inter.options.getString('opis', true);
  const label = inter.options.getString('przycisk') || 'Zweryfikuj';

  const e = new EmbedBuilder().setTitle(title).setDescription(desc).setColor(BRAND);
  const btn = new ButtonBuilder().setCustomId('verify_go').setLabel(label).setStyle(ButtonStyle.Success);
  const row = new ActionRowBuilder().addComponents(btn);
  const msg = await ch.send({ embeds: [e], components: [row] });

  CONFIG.verify.messages[msg.id] = { channelId: ch.id, take: take.id, give: give.id };
  save('config.json', CONFIG);

  return inter.reply({ content: `Weryfikacja wysłana do ${ch}.`, ephemeral: true });
}

async function cmdSetupSurvey(inter) {
  if (!inter.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild))
    return inter.reply({ content: 'Tylko administracja.', ephemeral: true });

  const ch = inter.options.getChannel('kanal', true);
  const title = inter.options.getString('tytul', true);
  const q     = inter.options.getString('pytanie', true);

  const e = surveyEmbed(title, q, 0, 0, inter.user);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('vote_yes').setLabel('Za').setEmoji('✅').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('vote_no').setLabel('Przeciw').setEmoji('❌').setStyle(ButtonStyle.Danger),
  );
  const msg = await ch.send({ embeds: [e], components: [row] });

  CONFIG.surveys.byMsg[msg.id] = { channelId: ch.id, title, question: q, yes: [], no: [] };
  save('config.json', CONFIG);

  return inter.reply({ content: `Ankieta wysłana do ${ch}.`, ephemeral: true });
}

async function cmdGiveawayStart(inter) {
  if (!inter.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild))
    return inter.reply({ content: 'Tylko administracja.', ephemeral: true });

  const ch = inter.options.getChannel('kanal', true);
  const title = inter.options.getString('tytul', true);
  const desc  = inter.options.getString('opis', true);
  const winners = inter.options.getInteger('zwyciezcy', true);
  const minutes = inter.options.getInteger('czas_min', true);
  const emoji = inter.options.getString('emoji') || '🎉';

  const endAt = Date.now() + minutes * 60 * 1000;
  const e = new EmbedBuilder()
    .setTitle(`🎁 ${title}`)
    .setDescription(`${desc}\n\n**Reaguj ${emoji}**, aby wziąć udział.\nLosowanie za **${minutes} min**.`)
    .setColor(BRAND);

  const msg = await ch.send({ embeds: [e] });
  try { await msg.react(emoji); } catch {}

  CONFIG.giveaways.byMsg[msg.id] = { channelId: ch.id, title, emoji, winners, endAt };
  save('config.json', CONFIG);

  scheduleGiveawayFinish(msg.id);
  return inter.reply({ content: `Konkurs uruchomiony w ${ch}.`, ephemeral: true });
}

function scheduleGiveawayFinish(msgId) {
  const g = CONFIG.giveaways.byMsg[msgId];
  if (!g) return;
  const delay = Math.max(0, g.endAt - Date.now());
  setTimeout(() => finishGiveaway(msgId).catch(() => {}), delay);
}

async function finishGiveaway(msgId) {
  const g = CONFIG.giveaways.byMsg[msgId];
  if (!g) return;
  try {
    const ch = await client.channels.fetch(g.channelId);
    const msg = await ch.messages.fetch(msgId);
    const reaction =
      msg.reactions.cache.find(r => r.emoji.toString() === g.emoji) ||
      msg.reactions.cache.first();
    if (!reaction) throw new Error('Brak reakcji');

    const users = await reaction.users.fetch();
    const pool = users.filter(u => !u.bot).map(u => u.id);
    if (!pool.length) {
      await ch.send(`❌ Brak uczestników w konkursie **${g.title}**.`);
    } else {
      const shuffled = pool.sort(() => Math.random() - 0.5);
      const winners = shuffled.slice(0, g.winners);
      await ch.send(`🎉 Zwycięzcy **${g.title}**: ${winners.map(id => `<@${id}>`).join(', ')}`);
    }
  } catch (e) {
    console.error('finishGiveaway:', e);
  } finally {
    delete CONFIG.giveaways.byMsg[msgId];
    save('config.json', CONFIG);
  }
}

async function cmdSetupBoost(inter) {
  if (!inter.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild))
    return inter.reply({ content: 'Tylko administracja.', ephemeral: true });

  const ch = inter.options.getChannel('kanal', true);
  const img = inter.options.getString('obraz_url') || null;
  CONFIG.boost.channelId = ch.id;
  CONFIG.boost.image = img;
  save('config.json', CONFIG);

  return inter.reply({ content: `Powiadomienia o boostach ustawione na ${ch}.`, ephemeral: true });
}
function extractMessageId(input) {
  // obsługa linku typu https://discord.com/channels/guildId/channelId/messageId
  const m = String(input).match(/\d{17,20}$/);
  return m ? m[0] : null;
}

async function cmdMenuItem(inter) {
  if (!inter.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild))
    return inter.reply({ content: 'Tylko administracja.', ephemeral: true });

  const ref   = inter.options.getString('wiadomosc', true);
  const label = inter.options.getString('opcja', true);
  const opis  = inter.options.getString('opis', true);
  const cena  = inter.options.getString('cena') || null;
  const img   = inter.options.getString('obraz_url') || null;
  const url   = inter.options.getString('link') || null;

  const msgId = extractMessageId(ref);
  if (!msgId) return inter.reply({ content: 'Nieprawidłowy link/ID wiadomości.', ephemeral: true });

  const menu = CONFIG.catalog.menus[msgId];
  if (!menu) return inter.reply({ content: 'Nie znalazłem tego menu w konfiguracji. Użyj najpierw /setup-menu.', ephemeral: true });

  // sprawdź, czy etykieta istnieje w tym menu
  const exists = menu.items.some(i => i.label === label);
  if (!exists) {
    return inter.reply({ content: `W tym menu nie ma opcji o etykiecie **${label}**. Sprawdź pisownię.`, ephemeral: true });
  }

  menu.details ||= {};
  menu.details[label] = { opis, cena, img, url };
  save('config.json', CONFIG);

  return inter.reply({ content: `✅ Zapisano szczegóły dla **${label}** w menu ${msgId}.`, ephemeral: true });
}

// ---- INTERACTIONS (naprawione) ----
client.on(Events.InteractionCreate, async (interaction) => {
  try {
    // 1) Slash-komendy
    if (interaction.isChatInputCommand()) {
      const n = interaction.commandName;
     if (n === 'menu-item')     return cmdMenuItem(interaction);
 if (n === 'setup-menu')     return cmdSetupMenu(interaction);
      if (n === 'setup-verify')   return cmdSetupVerify(interaction);
      if (n === 'setup-survey')   return cmdSetupSurvey(interaction);
      if (n === 'giveaway-start') return cmdGiveawayStart(interaction);
      if (n === 'setup-boost')    return cmdSetupBoost(interaction);
      if (n === 'setup-discount') return cmdSetupDiscount(interaction);
      if (n === 'setup-legit')    return cmdSetupLegit(interaction);
      if (n === 'setup-poll')     return cmdSetupPoll(interaction);
      if (n === 'setup-roles')    return cmdSetupRoles(interaction);
      return;
    }

    // 2) Każdy przycisk / select – natychmiastowe „ACK”, żeby nie wyskakiwało „aplikacja nie odpowiada”
    if ((interaction.isButton() || interaction.isStringSelectMenu())
        && !interaction.deferred && !interaction.replied) {
      try { await interaction.deferReply({ ephemeral: true }); } catch {}
    }

    // 3) PRZYCISKI
    if (interaction.isButton()) {
      const id = interaction.customId;

      // ZNIŻKI – losowanie z cooldownem 24h
      if (id === 'discount_draw') {
        const now = Date.now();
        const last = CONFIG.discounts.cooldowns[interaction.user.id] || 0;
        const DAY = 24 * 60 * 60 * 1000;
        if (now - last < DAY) {
          const left = DAY - (now - last);
          const h = Math.floor(left / 3600000);
          const m = Math.ceil((left % 3600000) / 60000);
          return interaction.editReply(`⏳ Masz cooldown. Spróbuj ponownie za **${h}h ${m}m**.`);
        }
        CONFIG.discounts.cooldowns[interaction.user.id] = now;
        save('config.json', CONFIG);

        const win = Math.random() < 0.05; // 5%
        if (win) {
          return interaction.editReply('🎉 Gratulacje! Wylosowałeś **10% zniżki** (ważne 48h). Skontaktuj się z nami w tickecie aby zrealiwoać zniżkę.');
        } else {
          return interaction.editReply('😔 Tym razem nic nie wpadło. Spróbuj za 24h!');
        }
      }

      // WYBÓR RÓL – toggle
      if (id.startsWith('role_toggle:')) {
        const roleId = id.split(':')[1];
        const role = interaction.guild.roles.cache.get(roleId);
        if (!role) return interaction.editReply('Ta rola już nie istnieje.');
        const me = interaction.guild.members.me;
        if (!me.permissions.has(PermissionsBitField.Flags.ManageRoles) || role.position >= me.roles.highest.position) {
          return interaction.editReply('Bot nie może zarządzać tą rolą. Przestaw kolejność ról i nadaj uprawnienie **Zarządzanie rolami**.');
        }

        const member = await interaction.guild.members.fetch(interaction.user.id);
        const has = member.roles.cache.has(roleId);
        try {
          if (has) { await member.roles.remove(roleId, 'Panel ról');  return interaction.editReply(`❎ Usunięto rolę **${role.name}**.`); }
          else     { await member.roles.add(roleId, 'Panel ról');     return interaction.editReply(`✅ Dodano rolę **${role.name}**.`); }
        } catch (e) {
          console.error('role-toggle', e);
          return interaction.editReply('Nie udało się zmienić roli.');
        }
      }


      // WERYFIKACJA
if (id === 'verify_go') {
  // Najpierw spróbuj dopasować po ID wiadomości (pewne), potem fallback po kanale
  const exact  = CONFIG.verify.messages[interaction.message.id];
  const byChan = Object.values(CONFIG.verify.messages).find(v => v.channelId === interaction.channelId);
  const entry  = exact || byChan;

  if (!entry) return interaction.editReply('Brak konfiguracji weryfikacji dla tej wiadomości.');

  const guild = interaction.guild;
  const me    = guild.members.me;

  if (!me.permissions.has(PermissionsBitField.Flags.ManageRoles)) {
    return interaction.editReply('Brak uprawnienia **Zarządzanie rolami**. Nadaj je roli bota.');
  }

  const takeRole = guild.roles.cache.get(entry.take) || null;
  const giveRole = guild.roles.cache.get(entry.give) || null;
  const mePos = me.roles.highest.position;

  // Hierarchia ról – rola bota musi być WYŻEJ niż te, którymi zarządza
  if (giveRole && giveRole.position >= mePos) {
    return interaction.editReply(`Rola bota musi być NAD rolą do nadania (**${giveRole.name}**). Przestaw kolejność ról i spróbuj ponownie.`);
  }
  if (takeRole && takeRole.position >= mePos) {
    return interaction.editReply(`Rola bota musi być NAD rolą do usunięcia (**${takeRole.name}**). Przestaw kolejność ról i spróbuj ponownie.`);
  }

  // Świeży member (bez polegania na cache)
  const member = await guild.members.fetch(interaction.user.id);

  // 1) Nadaj nową rolę (jeśli jeszcze nie ma)
  try {
    if (giveRole && !member.roles.cache.has(entry.give)) {
      await member.roles.add(entry.give, 'Weryfikacja');
    }
  } catch (e) {
    console.error('verify:add-fail', e);
    return interaction.editReply('Nie udało się **nadać** roli. Sprawdź uprawnienia bota i kolejność ról.');
  }

  // 2) Usuń starą rolę (robimy to od razu po nadaniu)
  try {
    if (takeRole) {
      await member.roles.remove(entry.take, 'Weryfikacja – usunięcie roli startowej');
    }
  } catch (e) {
    console.error('verify:remove-fail', e);
    return interaction.editReply('Rola została nadana ✅, ale nie udało się usunąć starej roli. Sprawdź, czy rola bota jest wyżej.');
  }

  return interaction.editReply('✅ Zweryfikowano — nowa rola nadana, stara usunięta.');
}

      // ANKIETA – głos
      if (id === 'vote_yes' || id === 'vote_no') {
        const msgId = interaction.message.id;
        const s = CONFIG.surveys.byMsg[msgId];
        if (!s) return interaction.editReply('Ta ankieta nie jest już aktywna.');

        s.yes = s.yes.filter(u => u !== interaction.user.id);
        s.no  = s.no.filter(u => u !== interaction.user.id);
        if (id === 'vote_yes') s.yes.push(interaction.user.id); else s.no.push(interaction.user.id);
        save('config.json', CONFIG);

        const e = surveyEmbed(
          s.title, s.question,
          s.yes.length, s.no.length,
          interaction.message.interaction?.user ?? interaction.user
        );
        await interaction.message.edit({ embeds: [e] });
        return interaction.editReply('👍 Zapisano Twój głos.');
      }
      return;
    }

    // 4) SELECT-MENU – odpowiedź po „defer”
  } catch (e) {
    console.error('Interaction error:', e);
    try {
      if (!interaction.replied) await interaction.editReply('⚠️ Wystąpił błąd. Sprawdź uprawnienia i spróbuj ponownie.');
    } catch {}
  }
});

// ---- BOOST ----
client.on(Events.GuildMemberUpdate, async (oldM, newM) => {
  try {
    if (!CONFIG.boost.channelId) return;
    const boostRole = newM.guild.roles.premiumSubscriberRole;
    if (!boostRole) return;
    const had = oldM.roles.cache.has(boostRole.id);
    const has = newM.roles.cache.has(boostRole.id);
    if (!had && has) {
      const ch = await client.channels.fetch(CONFIG.boost.channelId).catch(() => null);
      if (!ch) return;
      const e = new EmbedBuilder()
        .setTitle('💎 WARRIOR SHOP  × BOOST')
        .setDescription(`Dziękujemy ${newM} za ulepszenie serwera **${newM.guild.name}**!\n\n→ Dzięki boostowi dostajesz dostęp do strefy dla boosterów!`)
        .setColor(BRAND);
      if (CONFIG.boost.image) e.setImage(CONFIG.boost.image);
      await ch.send({ embeds: [e] });
    }
  } catch {}
});
// ====== DISCOUNT (panel) ======
async function cmdSetupDiscount(inter) {
  if (!inter.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild))
    return inter.reply({ content: 'Tylko administracja.', ephemeral: true });

  const ch   = inter.options.getChannel('kanal', true);
  const title= inter.options.getString('tytul', true);
  const desc = inter.options.getString('opis', true);
  const img  = inter.options.getString('obraz_url') || null;

  const e = new EmbedBuilder().setTitle(title).setDescription(desc).setColor(BRAND);
  if (img) e.setImage(img);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('discount_draw').setLabel('Wylosuj zniżkę').setStyle(ButtonStyle.Primary)
  );

  await ch.send({ embeds: [e], components: [row] });
  return inter.reply({ content: `Panel zniżek wysłany do ${ch}.`, ephemeral: true });
}

// ====== LEGITCHECK (licznik + helper) ======
async function cmdSetupLegit(inter) {
  if (!inter.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild))
    return inter.reply({ content: 'Tylko administracja.', ephemeral: true });

  const ch   = inter.options.getChannel('kanal', true);
  const base = inter.options.getString('baza_nazwy', true).toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'legitcheck';
  const help = inter.options.getString('pomoc', true);

  CONFIG.legit.channels[ch.id] = { base, count: 0, helperMessageId: null, helperText: help };
  save('config.json', CONFIG);

  try { await ch.setName(`${base}-0`); } catch {}
  return inter.reply({ content: `LEGITCHECK skonfigurowany dla ${ch}. Baza: \`${base}\`.`, ephemeral: true });
}

// Reaguj na wiadomości w kanale legit (inkrement, helper)
client.on(Events.MessageCreate, async (msg) => {
  try {
    if (msg.author.bot) return;
    const conf = CONFIG.legit.channels[msg.channelId];
    if (!conf) return;

    // blokada na 2 sekundy, by nie spamować rename
    if (LEGIT_LOCKS.get(msg.channelId)) return;
    LEGIT_LOCKS.set(msg.channelId, true);
    setTimeout(() => LEGIT_LOCKS.delete(msg.channelId), 2000);

    // +1 i rename kanału (wymaga Manage Channels)
    conf.count = (conf.count || 0) + 1;
    save('config.json', CONFIG);
    try { await msg.channel.setName(`${conf.base}-${conf.count}`); } catch (e) { console.warn('LEGIT rename fail:', e?.code || e?.message); }

    // usuń poprzedni helper (jeśli był nasz)
    if (conf.helperMessageId) {
      try {
        const old = await msg.channel.messages.fetch(conf.helperMessageId);
        if (old?.author?.id === client.user.id) await old.delete().catch(() => {});
      } catch {}
    }

    // wyślij nowy helper (wymaga Send Messages)
    const helper = new EmbedBuilder()
      .setTitle('✳WARRIOR SHO p × LEGITCHECKI')
      .setDescription(
        "**Jak poprawnie napisać legitcheck?**\n" +
        "```\n+rep @seller x(ilość) (produkt) (czas trwania)\n(cena) PLN [Metoda Płatności]\n```\n" +
        "**Przykład:**\n" +
        "• +rep @greenlipton  1x ROBUX  25 PLN [BLIK]\n\n" +
        (conf.helperText || "")
      )
      .setColor(BRAND);

    const sent = await msg.channel.send({ embeds: [helper] }).catch(() => null);
    if (sent) {
      conf.helperMessageId = sent.id;
      save('config.json', CONFIG);
    }
  } catch (e) {
    console.error('LEGIT onMessage error:', e);
  }
});

// ====== REAKCJE ✅/❌ ======
async function cmdSetupPoll(inter) {
  if (!inter.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild))
    return inter.reply({ content: 'Tylko administracja.', ephemeral: true });

  const ch    = inter.options.getChannel('kanal', true);
  const title = inter.options.getString('tytul', true);
  const desc  = inter.options.getString('opis', true);

  // ładne odstępy: każdą linię oddzielamy pustą
const pretty = desc
  .replaceAll('\\n', '\n')                 // pozwól wpisać dosłownie "\n"
  .split(/\s*;+\s*|\s*\|+\s*|\r?\n/g)      // rozdziel po ; lub | albo Enterach
  .map(s => s.trim())
  .filter(Boolean)
  .join('\n\n');                           // pusta linia między punktami

  const e = new EmbedBuilder().setTitle(title).setDescription(pretty).setColor(BRAND);
  const msg = await ch.send({ embeds: [e] });
  try { await msg.react('✅'); await msg.react('❌'); } catch {}

  CONFIG.poll.messages[msg.id] = { channelId: ch.id };
  save('config.json', CONFIG);

  return inter.reply({ content: `Ankieta reakcji wysłana do ${ch}.`, ephemeral: true });
}


// ====== WYBÓR RÓL (PRZYCISKI) ======
async function cmdSetupRoles(inter) {
  if (!inter.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild))
    return inter.reply({ content: 'Tylko administracja.', ephemeral: true });

  const ch = inter.options.getChannel('kanal', true);
  const roles = ['rola1','rola2','rola3','rola4','rola5'].map(k => inter.options.getRole(k)).filter(Boolean);
  if (!roles.length) return inter.reply({ content: 'Podaj przynajmniej jedną rolę.', ephemeral: true });

  const row = new ActionRowBuilder().addComponents(
    ...roles.map(r => new ButtonBuilder()
      .setCustomId(`role_toggle:${r.id}`)
      .setLabel(r.name.slice(0, 80))
      .setStyle(ButtonStyle.Secondary))
  );

  const e = new EmbedBuilder()
    .setTitle('📮 Ilusion Shøp × PINGI / ROLE')
    .setDescription('Kliknij przycisk, aby **włączyć/wyłączyć** daną rolę powiadomień.')
    .setColor(BRAND);

  const msg = await ch.send({ embeds: [e], components: [row] });

  CONFIG.roles.panels[msg.id] = { channelId: ch.id, roleIds: roles.map(r => r.id) };
  save('config.json', CONFIG);

  return inter.reply({ content: `Panel ról wysłany do ${ch}.`, ephemeral: true });
}

// ---- START ----
client.login(TOKEN);

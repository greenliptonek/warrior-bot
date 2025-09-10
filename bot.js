/**
 * PRO BOT — login-first registration (bez 401), brand color #7b00f7
 * Funkcje: LEGITCHECK, Zniżki (24h cooldown, 5% wygrana), Ankieta (✅ zostaje, ❌ = timeout 7 dni), Role (przyciski).
 * ENV (.env): DISCORD_TOKEN, GUILD_ID
 */

import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, Client,
  EmbedBuilder, Events, GatewayIntentBits, Partials, PermissionsBitField,
  SlashCommandBuilder,
} from 'discord.js';
import fs from 'fs';
import path from 'path';

const BRAND = 0x7b00f7; // HEX #7b00f7

// ===== PERSISTENCE =====
const DATA = path.join(process.cwd(), 'data');
if (!fs.existsSync(DATA)) fs.mkdirSync(DATA, { recursive: true });
const load = (name, fallback) => {
  const f = path.join(DATA, name);
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); }
  catch { fs.writeFileSync(f, JSON.stringify(fallback, null, 2)); return fallback; }
};
const save = (name, data) => fs.writeFileSync(path.join(DATA, name), JSON.stringify(data, null, 2));

let CONFIG = load('config.json', {
  legit: { channels: {} },
  poll: { messages: [] },
  rolesPanel: { messages: {} },
  discount: { messages: {} },
});
let COOLDOWNS = load('discount-cooldowns.json', { byUser: {} });

// ===== CLIENT =====
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,          // role, timeouts
    GatewayIntentBits.GuildMessages,         // legit channel
    GatewayIntentBits.GuildMessageReactions, // poll
  ],
  partials: [Partials.Channel, Partials.Message, Partials.Reaction, Partials.GuildMember, Partials.User],
});

// ===== COMMANDS (GUILD) =====
const commands = [
  new SlashCommandBuilder().setName('help').setDescription('Krótka pomoc'),
  new SlashCommandBuilder()
    .setName('setup-legit').setDescription('Skonfiguruj kanał LEGITCHECK (admin).')
    .addChannelOption(o => o.setName('kanal').setDescription('Kanał legitów').setRequired(true))
    .addStringOption(o => o.setName('baza_nazwy').setDescription('np. legitcheck').setRequired(true))
    .addStringOption(o => o.setName('pomoc').setDescription('instrukcja jak pisać +rep').setRequired(true)),
  new SlashCommandBuilder()
    .setName('setup-discount').setDescription('Wyślij panel losowania zniżki (admin).')
    .addChannelOption(o => o.setName('kanal').setDescription('Kanał panelu').setRequired(true))
    .addStringOption(o => o.setName('tytul').setDescription('Tytuł embedu').setRequired(true))
    .addStringOption(o => o.setName('opis').setDescription('Opis / zasady').setRequired(true))
    .addStringOption(o => o.setName('obraz_url').setDescription('Obraz URL (opcjonalnie)').setRequired(false)),
  new SlashCommandBuilder()
    .setName('setup-poll').setDescription('Wyślij wiadomość z reakcjami ✅/❌ (admin).')
    .addChannelOption(o => o.setName('kanal').setDescription('Kanał').setRequired(true))
    .addStringOption(o => o.setName('tytul').setDescription('Tytuł').setRequired(true))
    .addStringOption(o => o.setName('opis').setDescription('Opis / instrukcja').setRequired(true)),
  new SlashCommandBuilder()
    .setName('setup-roles').setDescription('Panel wyboru ról (admin).')
    .addChannelOption(o => o.setName('kanal').setDescription('Kanał panelu').setRequired(true))
    .addRoleOption(o => o.setName('rola1').setDescription('Rola 1').setRequired(true))
    .addRoleOption(o => o.setName('rola2').setDescription('Rola 2').setRequired(false))
    .addRoleOption(o => o.setName('rola3').setDescription('Rola 3').setRequired(false))
    .addRoleOption(o => o.setName('rola4').setDescription('Rola 4').setRequired(false))
    .addRoleOption(o => o.setName('rola5').setDescription('Rola 5').setRequired(false)),
].map(c => c.toJSON());

// ===== READY =====
client.once(Events.ClientReady, async (c) => {
  console.log(`✅ Zalogowano jako ${c.user.tag}`);
  client.user.setPresence({ activities: [{ name: '/help | /setup-*' }], status: 'online' });

  const guildId = process.env.GUILD_ID;
  if (!guildId) {
    console.warn('⚠️ Brakuje GUILD_ID w .env — komendy nie zostaną zarejestrowane.');
    return;
  }
  try {
    await c.application.commands.set(commands, guildId);
    console.log('✅ Zarejestrowano komendy (po zalogowaniu, per guild).');
  } catch (err) {
    console.error('❌ Błąd rejestracji komend:', err);
  }
});

// ===== INTERACTIONS =====
client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isChatInputCommand()) {
      const n = interaction.commandName;
      if (n === 'help') return cmdHelp(interaction);
      if (n === 'setup-legit') return cmdSetupLegit(interaction);
      if (n === 'setup-discount') return cmdSetupDiscount(interaction);
      if (n === 'setup-poll') return cmdSetupPoll(interaction);
      if (n === 'setup-roles') return cmdSetupRoles(interaction);
    }
    if (interaction.isButton()) {
      const [key, arg] = interaction.customId.split(':');
      if (key === 'discount_draw') return handleDiscountDraw(interaction, arg);
      if (key === 'role_toggle') return handleRoleToggle(interaction, arg);
    }
  } catch (e) {
    console.error('Interaction error:', e);
    if (interaction.isRepliable() && !interaction.replied) {
      interaction.reply({ content: '⚠️ Błąd. Spróbuj ponownie.', ephemeral: true }).catch(() => {});
    }
  }
});

// ===== HANDLERY KOMEND =====
async function cmdHelp(inter) {
  const e = new EmbedBuilder().setTitle('Pomoc').setColor(BRAND).setDescription([
    '• `/setup-legit kanal:#.. baza_nazwy:legitcheck pomoc:"+rep @sprzedawca 1x Produkt 59 PLN [BLIK]"`',
    '• `/setup-discount kanal:#.. tytul:"..." opis:"..."` (przycisk + cooldown 24h)',
    '• `/setup-poll kanal:#.. tytul:"..." opis:"..."` (✅/❌; ❌ = timeout 7 dni)',
    '• `/setup-roles kanal:#.. rola1:@.. [rola2..rola5]` (toggle przyciskiem)',
  ].join('\n'));
  return inter.reply({ embeds: [e], ephemeral: true });
}

async function cmdSetupLegit(inter) {
  if (!inter.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) return inter.reply({ content:'Tylko administracja.', ephemeral:true });
  const ch = inter.options.getChannel('kanal', true);
  const base = inter.options.getString('baza_nazwy', true).toLowerCase().replace(/[^a-z0-9_-]/g,'') || 'legitcheck';
  const help = inter.options.getString('pomoc', true);
  if (ch.type !== ChannelType.GuildText) return inter.reply({ content:'Wybierz **kanał tekstowy**.', ephemeral:true });
  CONFIG.legit.channels[ch.id] = { baseName: base, count: 0, helperMessageId: null, helperText: help };
  save('config.json', CONFIG);
  return inter.reply({ content:`LEGITCHECK skonfigurowany dla ${ch}. Baza: \`${base}\`.`, ephemeral:true });
}

async function cmdSetupDiscount(inter) {
  if (!inter.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) return inter.reply({ content:'Tylko administracja.', ephemeral:true });
  const ch = inter.options.getChannel('kanal', true);
  const title = inter.options.getString('tytul', true);
  const desc  = inter.options.getString('opis', true);
  const img   = inter.options.getString('obraz_url');
  const e = new EmbedBuilder().setTitle(title).setDescription(desc).setColor(BRAND);
  if (img) e.setImage(img);
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('discount_draw:main').setStyle(ButtonStyle.Primary).setLabel('Wylosuj Zniżkę'));
  const msg = await ch.send({ embeds:[e], components:[row] });
  CONFIG.discount.messages[msg.id] = { channelId: ch.id, title, text: desc };
  save('config.json', CONFIG);
  return inter.reply({ content:`Panel zniżek wysłany do ${ch}.`, ephemeral:true });
}
async function cmdSetupPoll(inter) {
  if (!inter.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) {
    return inter.reply({ content: 'Tylko administracja (Manage Guild).', ephemeral: true });
  }
  const ch = inter.options.getChannel('kanal', true);
  const title = inter.options.getString('tytul', true);
  const rawDesc = inter.options.getString('opis', true);
  const desc = rawDesc.replace(/\\n/g, '\n'); // pozwól pisać \n w slashu

  const e = new EmbedBuilder()
    .setTitle(title)
    .setDescription(desc)      // TYLKO opis – bez dodatkowych pól
    .setColor(BRAND);          // #7b00f7

  const msg = await ch.send({ embeds: [e] });
  try { await msg.react('✅'); await msg.react('❌'); } catch {}

  CONFIG.poll.messages.push({ channelId: ch.id, messageId: msg.id });
  save('config.json', CONFIG);

  return inter.reply({ content: `Wiadomość z reakcjami wysłana do ${ch}.`, ephemeral: true });
}

async function cmdSetupRoles(inter) {
  if (!inter.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) return inter.reply({ content:'Tylko administracja.', ephemeral:true });
  const ch = inter.options.getChannel('kanal', true);
  const roles = ['rola1','rola2','rola3','rola4','rola5'].map(n=>inter.options.getRole(n)).filter(Boolean);
  if (!roles.length) return inter.reply({ content:'Podaj przynajmniej jedną rolę.', ephemeral:true });
  const e = new EmbedBuilder().setTitle('Wybierz swoje role').setDescription('Kliknij przycisk, aby dodać/zdjąć rolę.').setColor(BRAND);
  const rows = [];
  for (let i=0;i<roles.length;i+=5) {
    const row = new ActionRowBuilder();
    for (const r of roles.slice(i,i+5)) row.addComponents(new ButtonBuilder().setCustomId(`role_toggle:${r.id}`).setLabel(r.name).setStyle(ButtonStyle.Secondary));
    rows.push(row);
  }
  const msg = await ch.send({ embeds:[e], components:rows });
  CONFIG.rolesPanel.messages[msg.id] = { channelId: ch.id, roleIds: roles.map(r=>r.id) };
  save('config.json', CONFIG);
  return inter.reply({ content:`Panel ról wysłany do ${ch}.`, ephemeral:true });
}

// ===== LEGITCHECK =====
client.on(Events.MessageCreate, async (msg) => {
  try {
    if (!msg.guild || msg.author.bot) return;
    const conf = CONFIG.legit.channels[msg.channel.id];
    if (!conf) return;
    conf.count = (conf.count || 0) + 1;
    const newName = `${conf.baseName}-${conf.count}`.slice(0,95);
    if (msg.channel.manageable) await msg.channel.setName(newName, 'LEGITCHECK counter').catch(()=>{});
    if (conf.helperMessageId) {
      const prev = await msg.channel.messages.fetch(conf.helperMessageId).catch(()=>null);
      if (prev) await prev.delete().catch(()=>{});
    }
    const helper = new EmbedBuilder().setTitle('Jak dodać LEGITCHECK?').setDescription(conf.helperText || 'Wpisz +rep wg wzoru.').setColor(BRAND);
    const sent = await msg.channel.send({ embeds:[helper] }).catch(()=>null);
    conf.helperMessageId = sent?.id || null;
    CONFIG.legit.channels[msg.channel.id] = conf;
    save('config.json', CONFIG);
  } catch (e) { console.error('LEGITCHECK error:', e); }
});

// ===== DISCOUNT (24h cooldown, 5% win) =====
async function handleDiscountDraw(inter) {
  await inter.deferReply({ ephemeral:true });
  try {
    const now = Date.now();
    const last = COOLDOWNS.byUser[inter.user.id] || 0;
    const DAY = 24*60*60*1000;
    if (now - last < DAY) {
      const left = DAY - (now - last);
      const h = Math.floor(left/3600000), m = Math.floor((left%3600000)/60000);
      return inter.editReply(`⏳ Odczekaj jeszcze ${h}h ${m}m.`);
    }
    const roll = Math.random();
    COOLDOWNS.byUser[inter.user.id] = now; save('discount-cooldowns.json', COOLDOWNS);
    if (roll < 0.05) return inter.editReply('🎉 Gratulacje! Wygrałeś **10% zniżki**. Zgłoś się do supportu po odbiór.');
    return inter.editReply('😔 Tym razem bez nagrody. Spróbuj jutro!');
  } catch (e) { console.error('discount error:', e); return inter.editReply('⚠️ Błąd techniczny.'); }
}

// ===== POLL: ✅ zostaje, ❌ = timeout 7 dni =====
client.on(Events.MessageReactionAdd, async (reaction, user) => {
  try {
    if (user.bot) return;
    if (reaction.partial) reaction = await reaction.fetch().catch(()=>reaction);
    const msg = reaction.message; if (!msg?.guild) return;
    const tracked = CONFIG.poll.messages.some(m => m.messageId === msg.id); if (!tracked) return;

    if (reaction.emoji.name === '❌') {
      const member = await msg.guild.members.fetch(user.id).catch(()=>null); if (!member) return;
      const me = msg.guild.members.me;
      if (!me.permissions.has(PermissionsBitField.Flags.ModerateMembers)) return;
      const SEVEN = 7*24*60*60*1000;
      await member.timeout(SEVEN, 'Poll ❌ reaction: 7-day break').catch(()=>{});
      await reaction.users.remove(user.id).catch(()=>{});
      try { await user.send('Dostałeś 7-dniową przerwę za reakcję ❌.'); } catch {}
    } else if (reaction.emoji.name === '✅') {
      // nic nie robimy — reakcja zostaje
    }
  } catch (e) { console.error('poll reaction error:', e); }
});

// ===== ROLE TOGGLE =====
async function handleRoleToggle(inter, roleId) {
  await inter.deferReply({ ephemeral:true });
  try {
    const role = await inter.guild.roles.fetch(roleId); if (!role) return inter.editReply('Nie znaleziono roli.');
    const me = inter.guild.members.me;
    if (!me.permissions.has(PermissionsBitField.Flags.ManageRoles)) return inter.editReply('Brakuje uprawnienia **Manage Roles** dla bota.');
    if (role.position >= me.roles.highest.position) return inter.editReply('Rola jest **wyżej** niż rola bota. Przeciągnij rolę bota ponad nią.');
    const member = await inter.guild.members.fetch(inter.user.id);
    if (member.roles.cache.has(roleId)) { await member.roles.remove(roleId, 'Role toggle off'); return inter.editReply(`Zdjęto rolę **${role.name}**.`); }
    await member.roles.add(roleId, 'Role toggle on'); return inter.editReply(`Nadano rolę **${role.name}**.`);
  } catch (e) { console.error('role toggle error:', e); return inter.editReply('⚠️ Błąd techniczny.'); }
}

// ===== BOOT =====
if (!process.env.DISCORD_TOKEN) { console.error('❌ Brak DISCORD_TOKEN w env.'); process.exit(1); }
client.login(process.env.DISCORD_TOKEN);

/**
 * "No skill": an extra that rolls only the dice and its own bonus, without a skill.
 * Run `npm run build` first, then `npm test`.
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createEnvironment, SYSTEM_ID } from "./harness/foundry-env.mjs";

const plain = (value) => JSON.parse(JSON.stringify(value));
const wait = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
const text = (element) => element?.textContent.replace(/\s+/g, " ").trim();

function sheetClass(env, name) {
    const registration = env.log.sheetRegistrations.find((r) => r.action === "register" && r.sheetClass.name === name);
    assert.ok(registration, `sheet ${name} is registered`);
    return registration.sheetClass;
}

async function setup({ language = "en", settings = {} } = {}) {
    const env = createEnvironment({ language, settings });
    await env.init();
    await env.ready();
    return env;
}

async function createHero(env, { skills = true, extras = [] } = {}) {
    const FateActor = env.CONFIG.Actor.documentClass;
    const actor = await FateActor.create({
        name: "Hero",
        type: "character",
        system: { fatepoints: { current: 3, refresh: 3 } },
        items: [
            ...(skills
                ? [
                      { _id: "skillAthletics01", name: "Athletics", type: "skill", system: { rank: 2 } },
                      { _id: "skillFight000001", name: "Fight", type: "skill", system: { rank: 3 } },
                  ]
                : []),
            ...extras,
        ],
    });
    env.game.actors.set(actor.id, actor);
    return actor;
}

const NO_SKILL_EXTRA = {
    _id: "extraAura0000001",
    name: "Aura",
    type: "extra",
    system: { skill: "@none", bonus: 2, fateCost: 1, description: "<p>A burning aura.</p>" },
};

async function renderCharacterSheet(env, actor) {
    const CharacterSheet = sheetClass(env, "CharacterSheet");
    const sheet = new CharacterSheet(actor);
    const html = await env.renderTemplate(sheet.template, await sheet.getData());
    const container = env.window.document.createElement("section");
    container.className = "window-content";
    container.innerHTML = html;
    env.window.document.body.append(container);
    sheet.activateListeners(env.window.$(container));
    return { sheet, container };
}

async function renderExtraSheet(env, item) {
    const ExtraSheet = sheetClass(env, "ExtraSheet");
    const sheet = new ExtraSheet(item);
    const container = env.window.document.createElement("div");
    container.innerHTML = await env.renderTemplate(sheet.template, await sheet.getData());
    return container;
}

const skillOptions = (container) =>
    [...container.querySelector('select[name="system.skill"]').options].map((option) => [option.value, option.textContent]);

/** Clicks the extra's dice line and returns the chat message */
async function rollExtra(env, container, id, { shiftKey = false, dice = [1, 0, 0, -1] } = {}) {
    env.setNextDiceResults(dice);
    const line = container.querySelector(`.fatex-extra-roll[data-item="${id}"]`);
    line.dispatchEvent(new env.window.MouseEvent("click", { bubbles: true, cancelable: true, shiftKey }));
    await wait();
    return env.log.chatMessages.at(-1);
}

function card(env, message) {
    const element = env.window.document.createElement("div");
    element.innerHTML = message.content;
    return element;
}

describe("extras rolled without a skill", () => {
    test("the skill list offers \"No skill\" right after \"None\"", async () => {
        const env = await setup();
        const actor = await createHero(env, { extras: [NO_SKILL_EXTRA, { _id: "extraSword000001", name: "Sword", type: "extra" }] });

        const sword = await renderExtraSheet(env, actor.items.get("extraSword000001"));
        assert.deepEqual(plain(skillOptions(sword)), [
            ["", "— None —"],
            ["@none", "No skill (roll the dice and the bonus only)"],
            ["Athletics", "Athletics (+2)"],
            ["Fight", "Fight (+3)"],
        ]);
        assert.equal(sword.querySelector('select[name="system.skill"]').value, "");
        assert.match(sword.textContent, /With "No skill", only the dice and the extra's bonus are rolled/);

        // Chosen: it's selected, and it isn't taken for a missing skill
        const aura = await renderExtraSheet(env, actor.items.get("extraAura0000001"));
        assert.equal(aura.querySelector('select[name="system.skill"]').value, "@none");
        assert.equal(skillOptions(aura).length, 4, "no \"not on this character\" entry");
        assert.doesNotMatch(aura.textContent, /not on this character/);

        // Also for an extra outside a character
        const ItemClass = env.CONFIG.Item.documentClass;
        const loose = await renderExtraSheet(env, new ItemClass({ _id: "extraWorld000001", name: "Loose", type: "extra", system: { skill: "@none" } }));
        assert.equal(loose.querySelector('select[name="system.skill"]').value, "@none");
    });

    test("the sheet shows \"No skill\" with the bonus and the cost, without a rank", async () => {
        const env = await setup();
        const actor = await createHero(env, { extras: [NO_SKILL_EXTRA] });
        const { container } = await renderCharacterSheet(env, actor);

        const line = container.querySelector('.fatex-extra-roll[data-item="extraAura0000001"]');
        assert.ok(line, "the extra rolls");
        assert.equal(text(line.querySelector(".fatex-extra-roll__skill")), "No skill");
        assert.ok(line.querySelector(".fatex-extra-roll__skill").classList.contains("fatex-extra-roll__skill--none"));
        assert.equal(line.querySelector(".fatex-extra-roll__rank"), null, "no rank");
        assert.equal(line.querySelector(".fatex-extra-roll__missing"), null);
        assert.ok(!line.classList.contains("fatex-extra-roll--missing"));
        assert.equal(text(line.querySelector(".fatex-extra-roll__bonus")), "bonus +2");
        assert.equal(text(line.querySelector(".fatex-extra-roll__cost")), "costs 1 FP");
        assert.equal(line.title, "Roll without a skill bonus +2 costs 1 FP");
        assert.ok(container.querySelector('.fatex-extra__name--rollable[data-item="extraAura0000001"]'), "its name rolls too");
        container.remove();
    });

    test("the roll uses only the dice and the bonus, even on a character without skills", async () => {
        const env = await setup();
        const actor = await createHero(env, { skills: false, extras: [NO_SKILL_EXTRA] });
        const { container } = await renderCharacterSheet(env, actor);

        const message = await rollExtra(env, container, "extraAura0000001", { dice: [1, 1, 0, -1] });
        const roll = message.flags[SYSTEM_ID].chatCard.rolls[0];
        assert.equal(roll.name, "No skill");
        assert.equal(roll.rank, 0);
        assert.equal(roll.bonus, 2);
        assert.deepEqual(plain(roll.options.extra), { name: "Aura", bonus: 2, fateCost: 1, description: "<p>A burning aura.</p>" });

        const element = card(env, message);
        assert.equal(text(element.querySelector(".fatex-headline--chat .fatex-headline__text")), "No skill");
        assert.equal(text(element.querySelector(".fatex-headline--chat .fatex-headline__icon")), "+0");
        assert.equal(text(element.querySelector(".fatex-roll__extra__name")), "Aura");
        assert.equal(text(element.querySelector(".fatex-roll__total")), "+3", "1 (dice) + 2 (bonus)");
        assert.equal(text(element.querySelector(".fatex-roll__extra-cost")), "spent 1 fate point");
        assert.match(text(element.querySelector(".fatex-roll__description")), /A burning aura/);
        assert.equal(actor.system.fatepoints.current, 2, "the cost was paid");

        // +2 on the card still works
        env.game.messages.set(message.id, message);
        const li = env.window.document.createElement("li");
        li.className = "chat-message message";
        li.dataset.messageId = message.id;
        li.innerHTML = message.content;
        env.window.document.body.append(li);
        env.Hooks.callAll("renderChatMessageHTML", message, li, {});
        li.querySelector('button[data-action="increase"]').click();
        await wait();
        assert.match(message.content, /fatex-roll__total">\+5</);
        assert.match(message.content, /fatex-headline__text">No skill</);
        li.remove();
        container.remove();
    });

    test("a penalty goes below zero, and shift-click doesn't make it a magic roll", async () => {
        const env = await setup({ settings: { [`${SYSTEM_ID}.guildCodexMagicSystemEnabled`]: true } });
        const actor = await createHero(env, {
            extras: [{ _id: "extraCurse000001", name: "Curse", type: "extra", system: { skill: "@none", bonus: -2 } }],
        });
        const { container } = await renderCharacterSheet(env, actor);
        const before = env.log.chatMessages.length;

        const message = await rollExtra(env, container, "extraCurse000001", { shiftKey: true, dice: [0, 0, 0, 0] });
        assert.equal(env.log.chatMessages.length, before + 1, "rolled");
        const roll = message.flags[SYSTEM_ID].chatCard.rolls[0];
        assert.equal(roll.options.magic, false);
        assert.equal(roll.options.magicCount, undefined);
        assert.equal(text(card(env, message).querySelector(".fatex-roll__total")), "-2");
        container.remove();
    });

    test("works with the 2d6 roll mode", async () => {
        const env = await setup({ settings: { [`${SYSTEM_ID}.enable2d6RollMode`]: true } });
        const actor = await createHero(env, { extras: [NO_SKILL_EXTRA] });
        const { container } = await renderCharacterSheet(env, actor);

        const message = await rollExtra(env, container, "extraAura0000001", { dice: [5, 2] });
        const roll = message.flags[SYSTEM_ID].chatCard.rolls[0];
        assert.equal(roll.options.rollmode, "1d6-1d6");
        assert.equal(text(card(env, message).querySelector(".fatex-roll__total")), "+5", "5 - 2 + 2 (bonus)");
        container.remove();
    });
});

describe("extras rolled without a skill (Português)", () => {
    test("opção, ficha e carta em português", async () => {
        const env = await setup({ language: "pt-BR" });
        const actor = await createHero(env, { extras: [NO_SKILL_EXTRA] });

        const sheet = await renderExtraSheet(env, actor.items.get("extraAura0000001"));
        assert.deepEqual(plain(skillOptions(sheet).slice(0, 2)), [
            ["", "— Nenhuma —"],
            ["@none", "Sem perícia (rola só os dados e o bônus)"],
        ]);

        const { container } = await renderCharacterSheet(env, actor);
        const line = container.querySelector('.fatex-extra-roll[data-item="extraAura0000001"]');
        assert.equal(text(line.querySelector(".fatex-extra-roll__skill")), "Sem perícia");
        assert.equal(line.title, "Rolar sem perícia bônus +2 custa 1 PD");

        const message = await rollExtra(env, container, "extraAura0000001");
        assert.equal(text(card(env, message).querySelector(".fatex-headline--chat .fatex-headline__text")), "Sem perícia");
        container.remove();
    });
});

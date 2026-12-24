// The quarter turns of lr_rotate_photos (GitHub issue #309; the plugin's Rotate.lua makes them). Lightroom's orientation
// codes name two corners: AB as shot, BC, CD and DA a quarter turn right each; a flipped photo goes through BA, AD, DC
// and CB instead [upstream claim: Automaat/lightroom-mcp@c1cda03 plugin/LightroomMCP.lrplugin/HandlerRotation.lua:9-13].
// Turning right and then left gives the start again, so the opposite direction is the undo.

const RIGHT: Readonly<Record<string, string>> = { AB: "BC", BC: "CD", CD: "DA", DA: "AB", BA: "AD", AD: "DC", DC: "CB", CB: "BA" };

export type Turn = "left" | "right";

/** The orientation after a quarter turn, by the orientation before it. */
export const TURNS: Readonly<Record<Turn, Readonly<Record<string, string>>>> = {
  right: RIGHT,
  left: Object.fromEntries(Object.entries(RIGHT).map(([before, after]) => [after, before])),
};

-- The "LrC-AVG" view in the menu of Lightroom's Metadata panel (GitHub issue #403), so that the user finds "AI edits"
-- without searching. Declared by Info.lua's LrMetadataTagsetFactory. "(plugin ID).*" is "All metadata defined by the
-- plug-in with the given ID" [handle: https://lrc.mcor.dev/modules/SDK%20-%20Metadata%20tagset%20provider.html, read
-- 2026-12-28]. The setup changes the ID here as it does in Info.lua (engine\src\setup\plugin-id.ts).

return {
    id = "LrCAVG",
    title = "LrC-AVG",
    items = {
        "com.adobe.filename",
        "com.adobe.copyname",
        "com.adobe.separator",
        "com.lrcavg.gateway.dev.*",
    },
}

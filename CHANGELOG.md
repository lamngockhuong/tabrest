# Changelog

## [0.10.0](https://github.com/lamngockhuong/tabrest/compare/v0.9.3...v0.10.0) (2026-12-31)


### Features

* **popup:** show the review prompt or an author's project in one pinned slot ([#201](https://github.com/lamngockhuong/tabrest/issues/201)) ([6cf877e](https://github.com/lamngockhuong/tabrest/commit/6cf877e37de013906128f8ce11bfda7c7ed54cf3))
* **website:** redesign the site with an interactive tab demo ([#203](https://github.com/lamngockhuong/tabrest/issues/203)) ([2c16c40](https://github.com/lamngockhuong/tabrest/commit/2c16c40de8bbea17213ab1027d7e4249aae30948))


### Bug Fixes

* make translations read naturally in all languages ([#199](https://github.com/lamngockhuong/tabrest/issues/199)) ([f23acd7](https://github.com/lamngockhuong/tabrest/commit/f23acd7f24d503339ba66bab9df94ee61fa71699))
* YouTube resume on slow videos, left-over favicon ring and onboarding count ([#205](https://github.com/lamngockhuong/tabrest/issues/205)) ([beb8a06](https://github.com/lamngockhuong/tabrest/commit/beb8a06d5f6c86d601032bb40e7601edaca83217))

## [0.9.3](https://github.com/lamngockhuong/tabrest/compare/v0.9.2...v0.9.3) (2026-12-28)


### Bug Fixes

* act on the popup's own window when several are open ([#179](https://github.com/lamngockhuong/tabrest/issues/179)) ([6c509da](https://github.com/lamngockhuong/tabrest/commit/6c509da4240648bb319098ad3a7a45e2c9fa906e)), refs [#167](https://github.com/lamngockhuong/tabrest/issues/167)
* change the unload-current shortcut to Alt+Shift+U ([#177](https://github.com/lamngockhuong/tabrest/issues/177)) ([0a6d9d9](https://github.com/lamngockhuong/tabrest/commit/0a6d9d9adb9213a6bb317d7e9d7ba008ea2f67e6)), refs [#157](https://github.com/lamngockhuong/tabrest/issues/157)
* check the per-tab heap limit when the RAM threshold is off ([#188](https://github.com/lamngockhuong/tabrest/issues/188)) ([b9bf773](https://github.com/lamngockhuong/tabrest/commit/b9bf77351db70303017a73a8e95e98d207c52d67)), refs [#170](https://github.com/lamngockhuong/tabrest/issues/170)
* correct small popup, side panel and translation problems ([#192](https://github.com/lamngockhuong/tabrest/issues/192)) ([cc96d08](https://github.com/lamngockhuong/tabrest/commit/cc96d0899831daecc27e3bc71dae9d01ed0b1489))
* count inactivity from when the user leaves a tab ([#184](https://github.com/lamngockhuong/tabrest/issues/184)) ([95bb57f](https://github.com/lamngockhuong/tabrest/commit/95bb57f080f9664a40e84bfb0fab28b72e28a276)), refs [#181](https://github.com/lamngockhuong/tabrest/issues/181)
* keep a protected tab open on Unload Current and say why ([#178](https://github.com/lamngockhuong/tabrest/issues/178)) ([c7c4570](https://github.com/lamngockhuong/tabrest/commit/c7c457011279ae1263e469b9193d7382a6e7477c)), refs [#158](https://github.com/lamngockhuong/tabrest/issues/158)
* keep outside settings changes when the options page is open ([#175](https://github.com/lamngockhuong/tabrest/issues/175)) ([a717ef7](https://github.com/lamngockhuong/tabrest/commit/a717ef7a6bb0f129a420909af6518c981213744f)), refs [#166](https://github.com/lamngockhuong/tabrest/issues/166)
* keep outside settings changes while an onboarding step is open ([#186](https://github.com/lamngockhuong/tabrest/issues/186)) ([3fc0f74](https://github.com/lamngockhuong/tabrest/commit/3fc0f74c6f5a391093a79e24b632b4bd252ec00d))
* keep snooze and activity time when unloading changes a tab's id ([#180](https://github.com/lamngockhuong/tabrest/issues/180)) ([3e265d2](https://github.com/lamngockhuong/tabrest/commit/3e265d2dce35d95cf4dfae46d0982d4b7c5a0123)), refs [#169](https://github.com/lamngockhuong/tabrest/issues/169)
* keep the suspend warning at the top right of the window ([#187](https://github.com/lamngockhuong/tabrest/issues/187)) ([c4393a4](https://github.com/lamngockhuong/tabrest/commit/c4393a45e0ff365725bba0e885df57b155815977)), refs [#168](https://github.com/lamngockhuong/tabrest/issues/168)
* keep the user's tab and settings changes made at the last moment ([#191](https://github.com/lamngockhuong/tabrest/issues/191)) ([5a2bfe4](https://github.com/lamngockhuong/tabrest/commit/5a2bfe4124ca8e4298130b22136b6caceff4f32d)), refs [#183](https://github.com/lamngockhuong/tabrest/issues/183)
* keep unmeasurable tabs from blocking the per-tab heap limit ([#193](https://github.com/lamngockhuong/tabrest/issues/193)) ([8fb7e81](https://github.com/lamngockhuong/tabrest/commit/8fb7e81796db51e758202682979995797dcae290)), refs [#190](https://github.com/lamngockhuong/tabrest/issues/190)
* open restored tabs and suspended links in the user's window ([#185](https://github.com/lamngockhuong/tabrest/issues/185)) ([94a648f](https://github.com/lamngockhuong/tabrest/commit/94a648f9b6eb92b13cccc92609575d36f5a30e21)), refs [#182](https://github.com/lamngockhuong/tabrest/issues/182)
* restore tab activity when an alarm wakes the service worker ([#174](https://github.com/lamngockhuong/tabrest/issues/174)) ([0937381](https://github.com/lamngockhuong/tabrest/commit/09373818aea06af2df91fd6718400fc6f3720261)), refs [#165](https://github.com/lamngockhuong/tabrest/issues/165)
* show the whole snooze menu on every tab row ([#189](https://github.com/lamngockhuong/tabrest/issues/189)) ([8137c5e](https://github.com/lamngockhuong/tabrest/commit/8137c5e7c9bda09ecf90c29ef184b91a00f4a0d2)), refs [#171](https://github.com/lamngockhuong/tabrest/issues/171)
* skip unloaded tabs when unloading the current tab ([#156](https://github.com/lamngockhuong/tabrest/issues/156)) ([40f8595](https://github.com/lamngockhuong/tabrest/commit/40f85950614697cb3dad0d237aaacca00c782500))
* translate keyboard shortcut descriptions ([#197](https://github.com/lamngockhuong/tabrest/issues/197)) ([1d0e9d8](https://github.com/lamngockhuong/tabrest/commit/1d0e9d8fd3801310befc407bb24124d990a549df)), refs [#196](https://github.com/lamngockhuong/tabrest/issues/196)
* translate remaining English text and keep the tab list up to date ([#195](https://github.com/lamngockhuong/tabrest/issues/195)) ([b63c9b7](https://github.com/lamngockhuong/tabrest/commit/b63c9b774966b8792335372317c798faff276cf3))

## [0.9.2](https://github.com/lamngockhuong/tabrest/compare/v0.9.1...v0.9.2) (2026-10-09)


### Bug Fixes

* keep extension storage from content scripts and load favicons locally ([#146](https://github.com/lamngockhuong/tabrest/issues/146)) ([895aa2d](https://github.com/lamngockhuong/tabrest/commit/895aa2d174c447c1bc14f5dbd48596c6298c107a))

## [0.9.1](https://github.com/lamngockhuong/tabrest/compare/v0.9.0...v0.9.1) (2026-10-09)


### Bug Fixes

* address remaining security audit findings ([#139](https://github.com/lamngockhuong/tabrest/issues/139)) ([a5cfa8c](https://github.com/lamngockhuong/tabrest/commit/a5cfa8cc7ad9d7e6d3093deb25cd9dbd78a041d8))
* **privacy:** redact IPv6 addresses from error reports ([#145](https://github.com/lamngockhuong/tabrest/issues/145)) ([05d6027](https://github.com/lamngockhuong/tabrest/commit/05d6027699963d2f5521e946b2d9bce57740a72e))
* restrict content-script messages and page-controlled form flag ([#142](https://github.com/lamngockhuong/tabrest/issues/142)) ([fad478c](https://github.com/lamngockhuong/tabrest/commit/fad478cf0f8cd7fe3f751b1496ccd8ee250a8a09))

## [0.9.0](https://github.com/lamngockhuong/tabrest/compare/v0.8.0...v0.9.0) (2026-10-08)


### Features

* **website:** add Japanese and Simplified Chinese locales ([#125](https://github.com/lamngockhuong/tabrest/issues/125)) ([1b2460a](https://github.com/lamngockhuong/tabrest/commit/1b2460a830c5d1cb8afc29da9f8e2668e560aa28))


### Bug Fixes

* address security audit findings ([#138](https://github.com/lamngockhuong/tabrest/issues/138)) ([c29cb50](https://github.com/lamngockhuong/tabrest/commit/c29cb50a4e66acc58c8ce86401f48fa8c14d2305))
* **website:** improve Vietnamese translation naturalness ([#127](https://github.com/lamngockhuong/tabrest/issues/127)) ([f5e7577](https://github.com/lamngockhuong/tabrest/commit/f5e7577b500d199ceab4b0ce6774cf772a1337f0))
* **website:** resync Vietnamese docs and correct FAQ crash-reporting claim ([#134](https://github.com/lamngockhuong/tabrest/issues/134)) ([624b42a](https://github.com/lamngockhuong/tabrest/commit/624b42a7fb578d85819603ec5dad08e99ec1063a))

## [0.8.0](https://github.com/lamngockhuong/tabrest/compare/v0.7.1...v0.8.0) (2026-07-20)


### Features

* add global pause toggle for auto-suspend ([#121](https://github.com/lamngockhuong/tabrest/issues/121)) ([aac2729](https://github.com/lamngockhuong/tabrest/commit/aac2729143c3273ee4a13038b11eb031e041e043))


### Bug Fixes

* **ci:** approve esbuild build script for pnpm 11 ([#123](https://github.com/lamngockhuong/tabrest/issues/123)) ([486eed7](https://github.com/lamngockhuong/tabrest/commit/486eed79b62b40b3030564a6b5d42b6e49cb4ae5))
* **deps:** update dependency astro to v7.1.1 ([#120](https://github.com/lamngockhuong/tabrest/issues/120)) ([ebc3523](https://github.com/lamngockhuong/tabrest/commit/ebc3523ae4a1be709940259687063c1122ac34ad))

## [0.7.1](https://github.com/lamngockhuong/tabrest/compare/v0.7.0...v0.7.1) (2026-07-16)


### Bug Fixes

* **background:** prevent "No current window" from chrome.tabs.create ([#117](https://github.com/lamngockhuong/tabrest/issues/117)) ([426c14e](https://github.com/lamngockhuong/tabrest/commit/426c14ea0462ca42130a6c29906a0beebd46b502))
* **deps:** update astro monorepo ([#114](https://github.com/lamngockhuong/tabrest/issues/114)) ([23f25b7](https://github.com/lamngockhuong/tabrest/commit/23f25b7ef113cdd7c8cb74bbf44463fa8df84c24))

## [0.7.0](https://github.com/lamngockhuong/tabrest/compare/v0.6.4...v0.7.0) (2026-07-13)


### Features

* add favicon discarded-tab indicator and localize context menu ([#111](https://github.com/lamngockhuong/tabrest/issues/111)) ([de36478](https://github.com/lamngockhuong/tabrest/commit/de36478a0c666f0b3e94b98c975aef0917480d00))
* **popup:** add button to open the side panel ([#112](https://github.com/lamngockhuong/tabrest/issues/112)) ([8155b9d](https://github.com/lamngockhuong/tabrest/commit/8155b9def6cb353da4e6ecd81e58b0d81a0a49e1))


### Bug Fixes

* **deps:** update astro monorepo ([#110](https://github.com/lamngockhuong/tabrest/issues/110)) ([0ea1151](https://github.com/lamngockhuong/tabrest/commit/0ea1151004a70fa0ce784e62c79dd64cb1a6bd26))
* **deps:** update astro monorepo ([#75](https://github.com/lamngockhuong/tabrest/issues/75)) ([062a6f7](https://github.com/lamngockhuong/tabrest/commit/062a6f725f4416eb141e6cf2a329582a3f2116a6))
* **deps:** update astro monorepo to v7 ([#101](https://github.com/lamngockhuong/tabrest/issues/101)) ([2d6952d](https://github.com/lamngockhuong/tabrest/commit/2d6952db7a754d16751268b048477a97d5b5e134))
* **deps:** update dependency marked to v18.0.6 ([#100](https://github.com/lamngockhuong/tabrest/issues/100)) ([82fdcf6](https://github.com/lamngockhuong/tabrest/commit/82fdcf634d63741f67eb09c36c1be253abbf96e5))

## [0.6.4](https://github.com/lamngockhuong/tabrest/compare/v0.6.3...v0.6.4) (2026-05-11)


### Bug Fixes

* **startup:** add two-pass discard to catch late-restored tabs ([#97](https://github.com/lamngockhuong/tabrest/issues/97)) ([18620a4](https://github.com/lamngockhuong/tabrest/commit/18620a4df98be30d701c19eef4e1d2c2e3562551))

## [0.6.3](https://github.com/lamngockhuong/tabrest/compare/v0.6.2...v0.6.3) (2026-05-06)


### Performance Improvements

* **startup:** parallelize init and batch tab discarding ([#90](https://github.com/lamngockhuong/tabrest/issues/90)) ([09f054d](https://github.com/lamngockhuong/tabrest/commit/09f054d9ebb0b79b38093c31342977987d4b6782))

## [0.6.2](https://github.com/lamngockhuong/tabrest/compare/v0.6.1...v0.6.2) (2026-05-06)


### Bug Fixes

* **background:** handle "No current window" error in service worker ([#88](https://github.com/lamngockhuong/tabrest/issues/88)) ([58cf188](https://github.com/lamngockhuong/tabrest/commit/58cf1887c1156d634a3ade2ba25518e1d8dd3931))

## [0.6.1](https://github.com/lamngockhuong/tabrest/compare/v0.6.0...v0.6.1) (2026-05-05)


### Bug Fixes

* **startup:** force-discard all tabs across every window on browser launch ([#86](https://github.com/lamngockhuong/tabrest/issues/86)) ([374f4b5](https://github.com/lamngockhuong/tabrest/commit/374f4b53c4619ffbcfa8d5b166acca9d0594d43b))

## [0.6.0](https://github.com/lamngockhuong/tabrest/compare/v0.5.1...v0.6.0) (2026-05-05)


### Features

* **settings:** add reset to defaults button ([#83](https://github.com/lamngockhuong/tabrest/issues/83)) ([bb6acdc](https://github.com/lamngockhuong/tabrest/commit/bb6acdc97a480f0a9152df5218352d06c11815ef))


### Bug Fixes

* **popup:** re-render tab list when auto-unload timer changes ([#85](https://github.com/lamngockhuong/tabrest/issues/85)) ([6cdd602](https://github.com/lamngockhuong/tabrest/commit/6cdd60288ce043c51793463b60c608ad20c02595))

## [0.5.1](https://github.com/lamngockhuong/tabrest/compare/v0.5.0...v0.5.1) (2026-05-05)


### Bug Fixes

* **popup:** improve text readability ([#81](https://github.com/lamngockhuong/tabrest/issues/81)) ([faa3e55](https://github.com/lamngockhuong/tabrest/commit/faa3e55b649c10a51f4c7cffb9ea48d95a7e65b1))
* **popup:** improve text readability with larger fonts and better contrast ([faa3e55](https://github.com/lamngockhuong/tabrest/commit/faa3e55b649c10a51f4c7cffb9ea48d95a7e65b1))

## [0.5.0](https://github.com/lamngockhuong/tabrest/compare/v0.4.0...v0.5.0) (2026-05-05)


### Features

* **popup:** add site whitelist toggle bar ([#79](https://github.com/lamngockhuong/tabrest/issues/79)) ([9058a98](https://github.com/lamngockhuong/tabrest/commit/9058a985d36857a416173d7c2c6b0b2b0b2466b0))

## [0.4.0](https://github.com/lamngockhuong/tabrest/compare/v0.3.0...v0.4.0) (2026-05-02)


### Features

* **whitelist:** surface Chrome Memory Saver coexistence note ([#68](https://github.com/lamngockhuong/tabrest/issues/68)) ([877f4c7](https://github.com/lamngockhuong/tabrest/commit/877f4c712a8079d57d9c6abd57a03968d3a47537))


### Bug Fixes

* **deps:** update dependency astro to v6.2.1 ([#66](https://github.com/lamngockhuong/tabrest/issues/66)) ([4e9d0f2](https://github.com/lamngockhuong/tabrest/commit/4e9d0f2b921de0ba47db9bf437b4abd5b26e53de))
* **popup:** harden tab list rendering against XSS ([#74](https://github.com/lamngockhuong/tabrest/issues/74)) ([19c3bb6](https://github.com/lamngockhuong/tabrest/commit/19c3bb641d7473dd09490f9a805346c9576d5ebd))

## [0.3.0](https://github.com/lamngockhuong/tabrest/compare/v0.2.1...v0.3.0) (2026-04-30)


### Features

* **i18n:** expand to 9 languages ([#63](https://github.com/lamngockhuong/tabrest/issues/63)) ([36bd90c](https://github.com/lamngockhuong/tabrest/commit/36bd90c182fc1ccd01745b0cc63c1d3d92f6d193))

## [0.2.1](https://github.com/lamngockhuong/tabrest/compare/v0.2.0...v0.2.1) (2026-04-29)


### Bug Fixes

* **options:** show correct Tabs Unloaded count and route reset through stats-collector ([#62](https://github.com/lamngockhuong/tabrest/issues/62)) ([0420a23](https://github.com/lamngockhuong/tabrest/commit/0420a23bdc130b163ff13eeba5f8b70bab5cd820))
* **popup:** improve dark-mode contrast for tab action icons and timer badge ([#60](https://github.com/lamngockhuong/tabrest/issues/60)) ([3cabd6c](https://github.com/lamngockhuong/tabrest/commit/3cabd6c7161793a90d0c88ebd17ae8f45664735b))

## [0.2.0](https://github.com/lamngockhuong/tabrest/compare/v0.1.0...v0.2.0) (2026-04-29)


### Features

* **onboarding:** interactive multi-step setup wizard ([#56](https://github.com/lamngockhuong/tabrest/issues/56)) ([6ae0dc3](https://github.com/lamngockhuong/tabrest/commit/6ae0dc3a0490f757053a0fdba2b1e3ab0cbb4aeb))


### Bug Fixes

* **deps:** update dependency astro to v6.1.10 ([#47](https://github.com/lamngockhuong/tabrest/issues/47)) ([c1ccdb0](https://github.com/lamngockhuong/tabrest/commit/c1ccdb07e6e001ab292d086a08a37d238eee3edd))

## [0.1.0](https://github.com/lamngockhuong/tabrest/compare/v0.0.5...v0.1.0) (2026-04-29)


### Features

* **error-reporter:** integrate Sentry SaaS for opt-in error reporting ([#50](https://github.com/lamngockhuong/tabrest/issues/50)) ([013ee7d](https://github.com/lamngockhuong/tabrest/commit/013ee7db342d11dea1e1cca69772c4613ca3195b))
* **settings:** add more granular timer and RAM threshold options ([#46](https://github.com/lamngockhuong/tabrest/issues/46)) ([dd7ec6a](https://github.com/lamngockhuong/tabrest/commit/dd7ec6ad28296667221c348fa09e0f2aecab4034))


### Bug Fixes

* **background:** whitelist wins over blacklist precedence ([#44](https://github.com/lamngockhuong/tabrest/issues/44)) ([1e19940](https://github.com/lamngockhuong/tabrest/commit/1e199404f75ad5d748adfe9528e67ce52850c0df))
* **error-reporter:** route manual bug reports through SW with anti-spam throttle ([#51](https://github.com/lamngockhuong/tabrest/issues/51)) ([203acf5](https://github.com/lamngockhuong/tabrest/commit/203acf589ca8df3e9794d65cfa9e9ddaf98d4f82))
* **popup:** correct protection badges for pinned/audio/form tabs ([#48](https://github.com/lamngockhuong/tabrest/issues/48)) ([df9c6f5](https://github.com/lamngockhuong/tabrest/commit/df9c6f5cb4e4e4e30edefbb8bc3854d2221f5200))
* **release-please:** bump minor for feat commits in pre-1.0.0 ([#52](https://github.com/lamngockhuong/tabrest/issues/52)) ([909c60b](https://github.com/lamngockhuong/tabrest/commit/909c60ba2879cb8858bf1f5dddacdf654d1e3084))
* timer badge h/m format + theme toggle alignment ([#49](https://github.com/lamngockhuong/tabrest/issues/49)) ([6125753](https://github.com/lamngockhuong/tabrest/commit/612575390ee4b4507b7074ea64be54261cd9fb53))

## [0.0.5](https://github.com/lamngockhuong/tabrest/compare/v0.0.4...v0.0.5) (2026-04-28)


### Features

* add error reporting and bug report functionality ([#21](https://github.com/lamngockhuong/tabrest/issues/21)) ([d368fe3](https://github.com/lamngockhuong/tabrest/commit/d368fe348d97c87a2bc5a131f1a98a767cd050f1))
* **options:** redesign settings page UI ([#35](https://github.com/lamngockhuong/tabrest/issues/35)) ([47e09b9](https://github.com/lamngockhuong/tabrest/commit/47e09b915beb97306386899f8279858792f98fea))
* **popup:** Sprint 1 — 5 tab management features ([#32](https://github.com/lamngockhuong/tabrest/issues/32)) ([a744c5e](https://github.com/lamngockhuong/tabrest/commit/a744c5e659f47fce50266f7cb5c8a84e9c415c03))
* **popup:** Sprint 1 Drowzy feature parity ([a744c5e](https://github.com/lamngockhuong/tabrest/commit/a744c5e659f47fce50266f7cb5c8a84e9c415c03))
* Sprint 2 — gated changelog, optional host perms, suspend warning toast ([#33](https://github.com/lamngockhuong/tabrest/issues/33)) ([fe3f2a6](https://github.com/lamngockhuong/tabrest/commit/fe3f2a633e9f7492931dbd2c8ebda5a5b133df52))
* Sprint 3 — side panel + whitelist/sessions import-export ([#34](https://github.com/lamngockhuong/tabrest/issues/34)) ([1b6a4e2](https://github.com/lamngockhuong/tabrest/commit/1b6a4e28e6bb109c9a72d83b0a46a9ce5d5caf15))
* **ui:** replace emoji glyphs with SVG icons ([#30](https://github.com/lamngockhuong/tabrest/issues/30)) ([a058166](https://github.com/lamngockhuong/tabrest/commit/a0581668f4962012f78a8c87521bf3f5b69d576e))


### Bug Fixes

* add snooze and offline protection for memory-based unloading ([9b386cc](https://github.com/lamngockhuong/tabrest/commit/9b386cc5b8be99ca6a8706fc9e923dbdf1e1f819))
* **background:** open side panel on toolbar click when enabled ([#36](https://github.com/lamngockhuong/tabrest/issues/36)) ([9707096](https://github.com/lamngockhuong/tabrest/commit/97070962d589fe503ae7e946c9e913653b9e2293))
* **deps:** update astro monorepo ([#16](https://github.com/lamngockhuong/tabrest/issues/16)) ([6c9cf18](https://github.com/lamngockhuong/tabrest/commit/6c9cf183d45c90024fe1038cb9da6a2bc745d9b3))
* **options:** request host permission for discarded-tab prefix toggle ([#38](https://github.com/lamngockhuong/tabrest/issues/38)) ([311718e](https://github.com/lamngockhuong/tabrest/commit/311718e4516b8194f8b4506625e95c36e2a8d142))
* **popup:** sidepanel and popup UX issues ([#37](https://github.com/lamngockhuong/tabrest/issues/37)) ([c3c0170](https://github.com/lamngockhuong/tabrest/commit/c3c0170a271a124562ec66a855393805ac742593))
* **popup:** tab groups display + search input focus styling ([#42](https://github.com/lamngockhuong/tabrest/issues/42)) ([676933d](https://github.com/lamngockhuong/tabrest/commit/676933dee65fd2f95f4616be38c7b8a455a104ad))
* **website:** approve esbuild and sharp build scripts ([#29](https://github.com/lamngockhuong/tabrest/issues/29)) ([3cb37dc](https://github.com/lamngockhuong/tabrest/commit/3cb37dc064295165be04f7d25dcbc104564ff0c6))

## [0.0.4](https://github.com/lamngockhuong/tabrest/compare/v0.0.3...v0.0.4) (2026-04-08)


### Features

* add multi-browser support for Chromium-based browsers ([e9a076f](https://github.com/lamngockhuong/tabrest/commit/e9a076ffd9384d05b470ad8ac06870ff6429f9fb))
* improve UI/UX with filter chips, external changelog, and dark mode fixes ([16af340](https://github.com/lamngockhuong/tabrest/commit/16af34023581bba519527775f242ab61b3237a62))
* **popup:** add tab filter chips and fix domain snooze cancel ([eaea1ca](https://github.com/lamngockhuong/tabrest/commit/eaea1ca82ad285e06210ebe9260bfb9a5ba53076))
* **website:** add back-to-top button and docs footer ([3e99bfd](https://github.com/lamngockhuong/tabrest/commit/3e99bfd32be3f8b6fb60a691e574e3851a12e9e5))

## [0.0.3](https://github.com/lamngockhuong/tabrest/compare/v0.0.2...v0.0.3) (2026-04-08)


### Features

* add copy tab list to clipboard button ([f21a27d](https://github.com/lamngockhuong/tabrest/commit/f21a27d0351ce97532b785fb68225446482a1e99))
* add snooze, scroll restore, offline skip, and notifications ([0c3474d](https://github.com/lamngockhuong/tabrest/commit/0c3474dfb1b1ff037bea3331fdc7acba0849ea82))

## [0.0.2](https://github.com/lamngockhuong/tabrest/compare/v0.0.1...v0.0.2) (2026-04-08)


### Features

* add 6 advanced features for tab management ([55245da](https://github.com/lamngockhuong/tabrest/commit/55245da89c59391a79d9eb7ad37baf27c420b599))
* add title prefix for discarded tabs ([0438fc4](https://github.com/lamngockhuong/tabrest/commit/0438fc4ffff6f5b445a9247de830956a0913dc7d))
* add toolbar context menu and improve UI/UX ([b05351d](https://github.com/lamngockhuong/tabrest/commit/b05351d0ce528cceac8eb66f9ee57897a47e9891))

## 0.0.1 (2026-04-07)


### Features

* add audio/form protection settings and protection indicators ([e65c68d](https://github.com/lamngockhuong/tabrest/commit/e65c68d2477b0859ddc96df4347cc7c70265ada8))
* add blacklist, improve form detection, fix tab group unloading ([b549ab7](https://github.com/lamngockhuong/tabrest/commit/b549ab7ca817b925036a4859ea93ad33ed1fd537))
* add dark mode to options page with cross-page sync ([a4a2d3c](https://github.com/lamngockhuong/tabrest/commit/a4a2d3cf00d6b80fcd473d3554d8c5f2435fb240))
* add force unload for protected tabs, optimize settings passing ([fa815a7](https://github.com/lamngockhuong/tabrest/commit/fa815a72859307e5eee07e09d9a91bf463322e24))
* add i18n support to popup and options pages ([c299d05](https://github.com/lamngockhuong/tabrest/commit/c299d0503d4ac0df13c9692371a1ce5bec4ec765))
* add tab list with status indicators in popup ([fc46c8d](https://github.com/lamngockhuong/tabrest/commit/fc46c8d8899006e653d70ab72ce44859baf27361))
* add theme system, sessions, stats, and UI modernization ([f16e982](https://github.com/lamngockhuong/tabrest/commit/f16e982addcebf6b4209eae736c0e40737bf07ae))
* add website with landing page and documentation ([53d673f](https://github.com/lamngockhuong/tabrest/commit/53d673fe42cdef0ea5f95731a1ecd3ab3da45793))
* **assets:** add Chrome Web Store promotional banners ([46078e3](https://github.com/lamngockhuong/tabrest/commit/46078e36529a769d6ad59a79b10173696b0960ae))
* **ci:** add automated release pipeline with release-please ([a59d8ce](https://github.com/lamngockhuong/tabrest/commit/a59d8ce2d8a82f3f3d4e5c44785b3570b126fd51))
* initial TabRest Chrome extension ([485b7b2](https://github.com/lamngockhuong/tabrest/commit/485b7b22ddcc7932b7c0faa8fa4bd09c112b9a3f))
* redesign logo with pillow + Zzz sleep indicator ([9c93942](https://github.com/lamngockhuong/tabrest/commit/9c93942929d0d25c08f4db60441ffc8cc1cfa50c))
* **website:** add i18n support with English and Vietnamese locales ([7d06e43](https://github.com/lamngockhuong/tabrest/commit/7d06e4310a02178330ac85bbae88872eef154be5))


### Bug Fixes

* **ci:** upgrade Node.js to v22 for Astro compatibility ([cfa24b6](https://github.com/lamngockhuong/tabrest/commit/cfa24b6a6898716f6df15ec956899a1526cf751a))
* silence expected "tab not found" errors during batch discard ([67f927a](https://github.com/lamngockhuong/tabrest/commit/67f927aaf5ad292edc28fcdbde354e5009e917aa))
* sync theme changes to onboarding page ([a28c0be](https://github.com/lamngockhuong/tabrest/commit/a28c0bea27ae043bcd86b38d4b03400cfe5f6f93))

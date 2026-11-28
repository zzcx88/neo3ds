// #418: which BIOS a build starts on, and whether the requested one was absent.
//
// Both converters used to fold this into one line of arithmetic, so a build where
// the user picked AES and neogeo.zip had no AES chip came out as MVS with the same
// neutral log line as an automatic choice. The rule itself is correct (springing to
// the only BIOS present is better than refusing to convert); what was missing is
// saying out loud that the choice could not be honoured. Split out here so it is the
// same rule on both fronts and Node can test it without a romset.

/**
 * @param {object} opts
 * @param {boolean} opts.hasAes  neogeo.zip holds an AES BIOS chip (neo-epo.bin / neo-po.bin)
 * @param {boolean} opts.hasMvs  neogeo.zip holds an MVS (arcade) BIOS chip
 * @param {boolean|null} opts.startMvs  converter choice: true = MVS, false = AES, null = automatic
 * @param {boolean} opts.preferMvs  the cart only works on the arcade BIOS (or a dev override asks for it)
 * @returns {{ mvs: boolean, overridden: 'aes'|'mvs'|null }}
 *   `mvs` is what the build boots; `overridden` names the system the user asked for
 *   when its chip was missing. Automatic picks never report an override.
 */
export function resolveBios({ hasAes, hasMvs, startMvs = null, preferMvs = false }) {
  const automatic = startMvs == null;
  const mvs = hasMvs && (!hasAes || (startMvs ?? preferMvs));
  // An explicit choice is only overridden when the other BIOS is actually the one
  // being packed: with neither chip present the caller has already failed.
  const overridden = automatic ? null
    : startMvs === false && !hasAes && hasMvs ? 'aes'
      : startMvs === true && !hasMvs && hasAes ? 'mvs'
        : null;
  return { mvs, overridden };
}

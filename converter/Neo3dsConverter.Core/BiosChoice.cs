using static Neo3dsConverter.Lang;

namespace Neo3dsConverter;

/// <summary>
/// #418: which BIOS a build starts on, and whether the requested one was absent.
/// Mirrors site/vendor/conv/bioschoice.js; both converters ask the same questions so
/// the two fronts cannot drift. Falling back to the only BIOS present is intended
/// (refusing to convert would be worse); the bug was doing it without a word.
/// </summary>
public static class BiosChoice
{
    /// <summary>The system the user explicitly asked for and did not get, or null.</summary>
    public enum Override
    {
        None,
        /// <summary>AES was picked but neogeo.zip has no home BIOS.</summary>
        Aes,
        /// <summary>MVS was picked but neogeo.zip has no arcade BIOS.</summary>
        Mvs,
    }

    public sealed record Result(bool Mvs, Override Overridden);

    /// <param name="hasAes">neogeo.zip holds a home BIOS chip (neo-epo.bin / neo-po.bin)</param>
    /// <param name="hasMvs">neogeo.zip holds an arcade BIOS chip</param>
    /// <param name="startMvs">converter choice: true = MVS, false = AES, null = automatic</param>
    /// <param name="preferMvs">the cart only works on the arcade BIOS (or the dev override asks for it)</param>
    public static Result Resolve(bool hasAes, bool hasMvs, bool? startMvs, bool preferMvs)
    {
        var mvs = hasMvs && (!hasAes || (startMvs ?? preferMvs));
        // An explicit choice is only overridden when the other BIOS is actually the one
        // being packed: with neither chip present the caller has already failed.
        var overridden = startMvs == null ? Override.None
            : startMvs == false && !hasAes && hasMvs ? Override.Aes
            : startMvs == true && !hasMvs && hasAes ? Override.Mvs
            : Override.None;
        return new Result(mvs, overridden);
    }

    /// <summary>The log line for an override, or null when the choice was honoured.</summary>
    public static string? Warning(Override overridden, string aesChips, string mvsChips) =>
        overridden switch
        {
            Override.Aes => L(
                $"  시스템: AES를 골랐지만 neogeo.zip에 AES 바이오스({aesChips})가 없습니다. MVS로 변환했습니다.",
                $"  System: AES was picked, but neogeo.zip has no AES BIOS ({aesChips}): built for MVS instead."),
            Override.Mvs => L(
                $"  시스템: MVS를 골랐지만 neogeo.zip에 MVS 바이오스({mvsChips})가 없습니다. AES로 변환했습니다.",
                $"  System: MVS was picked, but neogeo.zip has no MVS BIOS ({mvsChips}): built for AES instead."),
            _ => null,
        };
}

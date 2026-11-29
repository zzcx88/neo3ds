using Xunit;

namespace Neo3dsConverter.Tests;

/// <summary>
/// #418: the System pick must not be silently overridden. These cases pin the rule the
/// web converter asks too (site/vendor/conv/bioschoice.js → bioschoice/ tests), so a
/// change on one front that is not made on the other fails here.
/// </summary>
public sealed class BiosChoiceTests
{
    [Fact]
    public void BothChips_ChoiceIsHonoured()
    {
        var aes = BiosChoice.Resolve(hasAes: true, hasMvs: true, startMvs: false, preferMvs: false);
        Assert.False(aes.Mvs);
        Assert.Equal(BiosChoice.Override.None, aes.Overridden);

        var mvs = BiosChoice.Resolve(hasAes: true, hasMvs: true, startMvs: true, preferMvs: false);
        Assert.True(mvs.Mvs);
        Assert.Equal(BiosChoice.Override.None, mvs.Overridden);
    }

    [Fact]
    public void AesPickedWithoutAnAesChip_FallsBackAndReports()
    {
        // #417: the reported case.
        var r = BiosChoice.Resolve(hasAes: false, hasMvs: true, startMvs: false, preferMvs: false);
        Assert.True(r.Mvs);
        Assert.Equal(BiosChoice.Override.Aes, r.Overridden);
    }

    [Fact]
    public void MvsPickedWithoutAnMvsChip_FallsBackAndReports()
    {
        var r = BiosChoice.Resolve(hasAes: true, hasMvs: false, startMvs: true, preferMvs: false);
        Assert.False(r.Mvs);
        Assert.Equal(BiosChoice.Override.Mvs, r.Overridden);
    }

    [Theory]
    [InlineData(false, true, false)]
    [InlineData(true, false, false)]
    [InlineData(false, true, true)]
    [InlineData(true, false, true)]
    public void AutomaticChoice_NeverReportsAnOverride(bool hasAes, bool hasMvs, bool preferMvs)
    {
        // AUTO is not a promise the converter can break, so a lone chip is not news.
        var r = BiosChoice.Resolve(hasAes, hasMvs, startMvs: null, preferMvs);
        Assert.Equal(BiosChoice.Override.None, r.Overridden);
    }

    [Fact]
    public void AutomaticChoice_PrefersAesThenTheCartRule()
    {
        Assert.False(BiosChoice.Resolve(true, true, null, preferMvs: false).Mvs);
        Assert.True(BiosChoice.Resolve(true, true, null, preferMvs: true).Mvs);
    }

    [Fact]
    public void Warning_NamesTheMissingChips()
    {
        var aes = BiosChoice.Warning(BiosChoice.Override.Aes, "neo-epo.bin / neo-po.bin", "sp-s2.sp1");
        Assert.NotNull(aes);
        Assert.Contains("neo-epo.bin", aes);

        var mvs = BiosChoice.Warning(BiosChoice.Override.Mvs, "neo-epo.bin", "sp-s2.sp1 / sp-s.sp1");
        Assert.NotNull(mvs);
        Assert.Contains("sp-s2.sp1", mvs);

        Assert.Null(BiosChoice.Warning(BiosChoice.Override.None, "neo-epo.bin", "sp-s2.sp1"));
    }
}

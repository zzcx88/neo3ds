using Xunit;

namespace Neo3dsConverter.Tests;

/// <summary>#436: a path the GUI cannot use must come back as a failed job, not as an exception.</summary>
public sealed class CiaJobTests
{
    // An embedded NUL makes Path.GetFullPath throw, which is what an unusable picked path looks like.
    const string InvalidPath = "bad\0path.zip";

    /// <summary>Documents the gap TryFromRomZip covers: the old entry point throws for this path.</summary>
    [Fact]
    public void FromRomZip_ThrowsForAnInvalidPath() =>
        Assert.Throws<ArgumentException>(() => CiaJob.FromRomZip(InvalidPath));

    [Fact]
    public void TryFromRomZip_ReturnsAnUnconvertibleJobForAnInvalidPath()
    {
        var job = CiaJob.TryFromRomZip(InvalidPath);

        Assert.Null(job.Game);
        Assert.False(string.IsNullOrEmpty(job.Problem));
        Assert.Null(job.Failure); // a plain path exception has no conversion code
        Assert.Null(job.BiosZip);
        Assert.Equal(OutputFolder.DefaultDir(), job.OutputDir);
        Assert.False(string.IsNullOrEmpty(job.ProblemText));
    }
}

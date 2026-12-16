using Xunit;

namespace Neo3dsConverter.Tests;

/// <summary>#438: command-line values are validated as usage errors, not crashes or silent fallbacks.</summary>
public sealed class CommandLineValidationTests
{
    // The suite is serialized (AssemblyInfo.cs), so switching Lang for the English message is safe.
    static T InEnglish<T>(Func<T> action)
    {
        bool saved = Lang.Korean;
        Lang.Set(false, remember: false);
        try { return action(); }
        finally { Lang.Set(saved, remember: false); }
    }

    static (int Exit, string Error, bool Built) RunCapturingError(string[] args)
    {
        bool built = false;
        using var error = new StringWriter();
        TextWriter previous = Console.Error;
        try
        {
            Console.SetError(error);
            int exit = CommandLine.Run(args, (_, _) => { built = true; return "should-not-build.cia"; });
            return (exit, error.ToString(), built);
        }
        finally { Console.SetError(previous); }
    }

    // Lang's file path is private; the set action seam proves an invalid --lang is never remembered.
    [Fact]
    public void ArtSheetWithoutValueIsUsageError()
    {
        var (exit, error, built) = InEnglish(() => RunCapturingError(["--art-sheet"]));

        Assert.Equal(1, exit);
        Assert.False(built);
        Assert.Contains("Put a value after --art-sheet.", error);
    }

    [Theory]
    [InlineData("-h")]
    [InlineData("--pack")]
    public void FlagValueThatLooksLikeAFlagIsMissing(string value)
    {
        string zip = Path.Combine(Path.GetTempPath(), "neo3ds-cli-438", "mslug.zip");

        var (exit, error, built) = InEnglish(() => RunCapturingError([zip, "--title", value]));

        Assert.Equal(1, exit);
        Assert.False(built);
        Assert.Contains("Put a value after --title.", error);
    }

    [Fact]
    public void SystemRejectsUnknownValue()
    {
        var (exit, error, built) = InEnglish(() => RunCapturingError(["mslug.zip", "--system", "mvss"]));

        Assert.Equal(1, exit);
        Assert.False(built);
        Assert.Contains("--system mvss: use aes or mvs", error);
    }

    [Theory]
    [InlineData("AES", false)]
    [InlineData("aes", false)]
    [InlineData("MVS", true)]
    [InlineData("mvs", true)]
    public void SystemSetsStartMvs(string value, bool expected)
    {
        bool? startMvs = null;

        int exit = CommandLine.Run(["mslug.zip", "--system", value], (job, _) =>
        {
            startMvs = job.StartMvs;
            return "fake.cia";
        });

        Assert.Equal(0, exit);
        Assert.Equal((bool?)expected, startMvs);
    }

    [Fact]
    public void LangRejectsUnknownValueWithoutRememberingIt()
    {
        bool remembered = false;
        string[] rest = CommandLine.TakeLang(["--lang", "fr"], _ => remembered = true);
        var (exit, error, _) = InEnglish(() => RunCapturingError(rest));

        Assert.Equal(["--lang", "fr"], rest);
        Assert.False(remembered);
        Assert.Equal(1, exit);
        Assert.Contains("--lang fr: use ko or en", error);
    }

    [Fact]
    public void LangConsumesEveryValidPairAndLastOneWins()
    {
        bool? remembered = null;
        string[] rest = CommandLine.TakeLang(["--lang", "ko", "--lang", "en", "game.zip"], value => remembered = value);

        Assert.Equal(["game.zip"], rest);
        Assert.False(remembered);
    }

    [Fact]
    public void LangWithoutValueIsUsageError()
    {
        string[] rest = CommandLine.TakeLang(["--lang"]);
        var (exit, error, _) = InEnglish(() => RunCapturingError(rest));

        Assert.Equal(["--lang"], rest);
        Assert.Equal(1, exit);
        Assert.Contains("Put a value after --lang.", error);
    }

    [Fact]
    public void HelpAfterOtherArgumentsStillShowsHelp()
    {
        bool built = false;
        using var output = new StringWriter();
        TextWriter previous = Console.Out;
        int exit;
        try
        {
            Console.SetOut(output);
            exit = InEnglish(() => CommandLine.Run(["mslug.zip", "--help"], (_, _) => { built = true; return "no.cia"; }));
        }
        finally { Console.SetOut(previous); }

        Assert.Equal(0, exit);
        Assert.False(built);
        Assert.Contains("Usage:", output.ToString());
    }

    // #439: --art-sheet stays as a developer check but is not offered in the help text.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void HelpDoesNotMentionArtSheet(bool korean)
    {
        bool built = false;
        using var output = new StringWriter();
        TextWriter previous = Console.Out;
        bool saved = Lang.Korean;
        int exit;
        try
        {
            Console.SetOut(output);
            Lang.Set(korean, remember: false);
            exit = CommandLine.Run(["--help"], (_, _) => { built = true; return "no.cia"; });
        }
        finally
        {
            Console.SetOut(previous);
            Lang.Set(saved, remember: false);
        }

        Assert.Equal(0, exit);
        Assert.False(built);
        Assert.DoesNotContain("--art-sheet", output.ToString());
    }
}

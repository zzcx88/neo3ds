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

    // Lang's file path is private; mirror it so the test can prove an invalid --lang is not saved.
    static string LangSettingFile =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "neo3ds", "lang.txt");

    static string? ReadLangSetting() => File.Exists(LangSettingFile) ? File.ReadAllText(LangSettingFile) : null;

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

    [Fact]
    public void LangRejectsUnknownValueWithoutRememberingIt()
    {
        string? before = ReadLangSetting();
        string[] rest = CommandLine.TakeLang(["--lang", "fr"]);
        var (exit, error, _) = InEnglish(() => RunCapturingError(rest));

        Assert.Equal(["--lang", "fr"], rest);
        Assert.Equal(before, ReadLangSetting());
        Assert.Equal(1, exit);
        Assert.Contains("--lang fr: use ko or en", error);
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
}

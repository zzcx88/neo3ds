using static Neo3dsConverter.Lang;
namespace Neo3dsConverter;

/// <summary>Single-window converter: pick a romset zip, press the button, get a CIA.
/// Several zips at once are converted one after the other, each with its own title and generated art.</summary>
public sealed class MainForm : Form
{
    readonly TextBox romBox = new() { ReadOnly = true, Dock = DockStyle.Fill };
    readonly TextBox titleBox = new() { Dock = DockStyle.Fill };
    readonly TextBox outBox = new() { Dock = DockStyle.Fill };
    readonly Label biosLabel = new() { AutoSize = true, Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft };
    readonly Label setLabel = new() { AutoSize = false, Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft };
    readonly ComboBox systemBox = new() { Dock = DockStyle.Fill, DropDownStyle = ComboBoxStyle.DropDownList };
    readonly ComboBox regionBox = new() { Dock = DockStyle.Fill, DropDownStyle = ComboBoxStyle.DropDownList };
    readonly TextBox iconBox = new() { ReadOnly = true, Dock = DockStyle.Fill, PlaceholderText = L("자동 생성 (약어 + 넘버링)", "generated (abbreviation + number)") };
    readonly TextBox bannerBox = new() { ReadOnly = true, Dock = DockStyle.Fill, PlaceholderText = L("자동 생성 (게임 이름)", "generated (game title)") };
    readonly PictureBox iconPreview = new() { Size = new Size(96, 96), SizeMode = PictureBoxSizeMode.Zoom, Margin = new Padding(0, 0, 12, 0) };
    readonly PictureBox bannerPreview = new() { Size = new Size(Art.BannerW, Art.BannerH), SizeMode = PictureBoxSizeMode.Zoom };
    readonly Button buildButton = new() { Text = L("CIA 만들기", "Build CIA"), Dock = DockStyle.Fill, Height = 40, Enabled = false };
    readonly Button packButton = new() { Text = L("런처용 파일 만들기", "Launcher file"), Dock = DockStyle.Fill, Height = 40, Enabled = false };
    readonly Button launcherButton = new() { Text = L("런처 CIA 만들기 (게임 목록 앱, 한 번만 설치)", "Build the launcher CIA (game list app, install once)"), Dock = DockStyle.Fill, Height = 34 };
    readonly Button sendButton = new() { Text = L("3DS로 보내기 (QR)", "Send to 3DS (QR)"), Dock = DockStyle.Fill, Height = 34 };
    readonly TextBox logBox = new()
    {
        Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Dock = DockStyle.Fill,
        Font = new Font("Consolas", 9f), BackColor = Color.FromArgb(24, 24, 28), ForeColor = Color.Gainsboro,
    };

    CiaJob? job;
    /// <summary>#255: CIAs built this session; the dialog lists them first.</summary>
    readonly List<SessionCia> built = new();
    /// <summary>#306: the one send window, modeless so the converter stays usable while it serves.</summary>
    SendDialog? sendDialog;
    /// <summary>The zips picked together (two or more); empty when one game is picked.</summary>
    readonly List<CiaJob> batch = new();
    Control? iconButtons, bannerButtons;
    /// <summary>#402: lines waiting for the next 100ms batch, and the log's kept lines.</summary>
    readonly LogBuffer logBuffer = new("\r\n");
    readonly System.Windows.Forms.Timer logTimer;
    /// <summary>#402: the log follows its end only while a build runs; afterwards the reader scrolls freely.</summary>
    bool logFollowsEnd;

    /// <summary>Set when the window closed to reopen in the other language.</summary>
    public bool Restart { get; private set; }

    public MainForm()
    {
        Text = L("neo3ds 변환기 - 네오지오 롬 → 3DS CIA", "neo3ds converter - Neo Geo ROM → 3DS CIA");
        ClientSize = new Size(660, 833);
        MinimumSize = new Size(560, 773);
        Font = new Font("Malgun Gothic", 9.5f);
        AllowDrop = true;

        var grid = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 3, Padding = new Padding(10) };
        grid.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 90));
        grid.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        grid.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 90));

        var browseRom = new Button { Text = L("찾아보기...", "Browse..."), Dock = DockStyle.Fill };
        var browseOut = new Button { Text = L("변경...", "Change..."), Dock = DockStyle.Fill };
        browseRom.Click += (_, _) => PickRom();
        browseOut.Click += (_, _) => PickOutput();
        buildButton.Click += async (_, _) => await BuildAsync(pack: false);
        packButton.Click += async (_, _) => await BuildAsync(pack: true);
        launcherButton.Click += async (_, _) => await BuildLauncherAsync();
        sendButton.Click += (_, _) => SendTo3ds();

        AddRow(grid, L("롬 파일", "ROM zip"), romBox, browseRom);
        AddRow(grid, L("롬셋", "Romset"), setLabel, null);
        AddRow(grid, L("바이오스", "BIOS"), biosLabel, null);
        AddRow(grid, L("게임 이름", "Title"), titleBox, null);
        systemBox.Items.AddRange(new object[] {
            L("자동 (가정용 AES, 필요한 게임만 MVS)", "Automatic (home AES, MVS where a game needs it)"),
            L("AES (가정용)", "AES (home console)"),
            L("MVS (아케이드)", "MVS (arcade)"),
        });
        systemBox.SelectedIndex = 0;
        AddRow(grid, L("시스템", "System"), systemBox, null);
        regionBox.Items.AddRange(new object[] {
            L("유럽·아시아 (기본)", "Europe/Asia (default)"),
            L("일본 (메탈슬러그 피 표현 등 무검열, 일본어)", "Japan (uncensored, e.g. blood in Metal Slug; Japanese text)"),
            L("미국", "USA"),
        });
        regionBox.SelectedIndex = 0;
        AddRow(grid, L("지역", "Region"), regionBox, null);
        iconButtons = ImageButtons(iconBox, L("아이콘 (48×48로 맞춰집니다)", "Icon (fitted to 48×48)"));
        bannerButtons = ImageButtons(bannerBox, L("배너 (256×128로 맞춰집니다)", "Banner (fitted to 256×128)"));
        AddRow(grid, L("아이콘", "Icon"), iconBox, iconButtons);
        AddRow(grid, L("배너", "Banner"), bannerBox, bannerButtons);
        var previews = new FlowLayoutPanel { Dock = DockStyle.Fill, WrapContents = false, BackColor = Color.FromArgb(40, 40, 44) };
        previews.Controls.Add(iconPreview);
        previews.Controls.Add(bannerPreview);
        grid.Controls.Add(previews, 1, grid.RowCount);
        grid.SetColumnSpan(previews, 2);
        grid.RowStyles.Add(new RowStyle(SizeType.Absolute, Art.BannerH + 8));
        grid.RowCount++;
        AddRow(grid, L("저장 위치", "Save to"), outBox, browseOut);
        outBox.Text = OutputFolder.DefaultDir(); // #404: until a zip is picked, and for the launcher CIA
        titleBox.TextChanged += (_, _) => UpdatePreview();
        // Either a CIA per game, or a .neo3ds file per game for the launcher
        var builds = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, Margin = Padding.Empty };
        builds.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50));
        builds.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50));
        builds.Controls.Add(buildButton, 0, 0);
        builds.Controls.Add(packButton, 1, 0);
        grid.Controls.Add(builds, 0, grid.RowCount);
        grid.SetColumnSpan(builds, 2);
        // Switches the language and reopens the window (Program runs it again while Restart is set).
        var language = new Button { Text = Korean ? "English" : "한국어", Dock = DockStyle.Fill, Height = 40 };
        language.Click += (_, _) => { Set(!Korean, remember: true); Restart = true; Close(); };
        grid.Controls.Add(language, 2, grid.RowCount);
        grid.RowStyles.Add(new RowStyle(SizeType.Absolute, 48));
        grid.RowCount++;
        grid.Controls.Add(launcherButton, 0, grid.RowCount);
        grid.SetColumnSpan(launcherButton, 3);
        grid.RowStyles.Add(new RowStyle(SizeType.Absolute, 42));
        grid.RowCount++;
        grid.Controls.Add(sendButton, 0, grid.RowCount);
        grid.SetColumnSpan(sendButton, 3);
        grid.RowStyles.Add(new RowStyle(SizeType.Absolute, 42));
        grid.RowCount++;
        grid.Controls.Add(logBox, 0, grid.RowCount);
        grid.SetColumnSpan(logBox, 3);
        grid.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        grid.RowCount++;
        Controls.Add(grid);

        DragEnter += (_, e) => e.Effect = DroppedZips(e).Length > 0 ? DragDropEffects.Copy : DragDropEffects.None;
        DragDrop += (_, e) => LoadRoms(DroppedZips(e));
        // #402: one write per 100ms keeps a 150-game batch off the UI thread's critical path.
        logTimer = new System.Windows.Forms.Timer { Interval = LogBuffer.FlushMilliseconds };
        logTimer.Tick += (_, _) => FlushLog();
        logTimer.Start();
        FormClosing += (_, _) => { logTimer.Stop(); sendDialog?.Close(); };

        Log(L("MAME 네오지오 롬셋 zip(예: kof98.zip)을 이 창에 끌어다 놓거나 [찾아보기]를 누르세요.", "Drop a MAME Neo Geo romset zip (e.g. kof98.zip) on this window or press [Browse...]."));
        Log(L("MAME 롬셋 zip만 지원합니다. MAME 규격(롬셋 이름·칩 CRC)과 다른 롬셋은 변환되지 않습니다.", "Only MAME romset zips are supported. A romset whose names or chip CRCs differ from MAME's does not convert."));
        Log(L("여러 개를 한꺼번에 놓거나 고르면 차례로 변환합니다.", "Drop or pick several to convert them one after the other."));
        Log(L("neogeo.zip(바이오스)은 롬과 같은 폴더에 있어야 합니다.", "neogeo.zip (BIOS) must be in the same folder as the game zip."));
    }

    static void AddRow(TableLayoutPanel grid, string label, Control main, Control? side)
    {
        int row = grid.RowCount++;
        grid.RowStyles.Add(new RowStyle(SizeType.Absolute, 34));
        grid.Controls.Add(new Label { Text = label, Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft }, 0, row);
        grid.Controls.Add(main, 1, row);
        if (side != null) grid.Controls.Add(side, 2, row);
    }

    /// <summary>[선택] picks a picture for the box, [X] goes back to the generated one.</summary>
    Control ImageButtons(TextBox box, string what)
    {
        var panel = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, Margin = Padding.Empty };
        panel.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        panel.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 30));
        var pick = new Button { Text = L("선택...", "Pick..."), Dock = DockStyle.Fill };
        var clear = new Button { Text = "✕", Dock = DockStyle.Fill };
        pick.Click += (_, _) =>
        {
            using var dlg = new OpenFileDialog { Filter = L("이미지", "Images") + " (*.png;*.jpg;*.jpeg;*.bmp;*.gif)|*.png;*.jpg;*.jpeg;*.bmp;*.gif", Title = what };
            if (dlg.ShowDialog(this) != DialogResult.OK) return;
            box.Text = dlg.FileName;
            UpdatePreview();
        };
        clear.Click += (_, _) => { box.Text = ""; UpdatePreview(); };
        panel.Controls.Add(pick, 0, 0);
        panel.Controls.Add(clear, 1, 0);
        return panel;
    }

    string? IconImage => string.IsNullOrEmpty(iconBox.Text) ? null : iconBox.Text;
    string? BannerImage => string.IsNullOrEmpty(bannerBox.Text) ? null : bannerBox.Text;
    string CurrentTitle => string.IsNullOrWhiteSpace(titleBox.Text) ? job?.Title ?? "" : titleBox.Text.Trim();

    /// <summary>Shows the HOME menu icon (2x) and banner exactly as they will be built.</summary>
    void UpdatePreview()
    {
        if (job == null) return;
        try
        {
            SetPreview(iconPreview, Art.Icon(CurrentTitle, IconImage).ToBitmap());
            SetPreview(bannerPreview, Art.Banner(CurrentTitle, BannerImage).ToBitmap());
        }
        catch (Exception e)
        {
            Log(L("이미지를 읽지 못했습니다: ", "Can't read the picture: ") + FailureText.LogLines(e));
        }
    }

    static void SetPreview(PictureBox box, Bitmap? bmp)
    {
        var old = box.Image;
        box.Image = bmp;
        old?.Dispose();
    }

    static string[] DroppedZips(DragEventArgs e) =>
        e.Data?.GetData(DataFormats.FileDrop) is string[] files
            ? files.Where(f => f.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)).ToArray()
            : Array.Empty<string>();

    void PickRom()
    {
        using var dlg = new OpenFileDialog
        {
            Filter = L("MAME 네오지오 롬셋", "MAME Neo Geo romset") + " (*.zip)|*.zip",
            Title = L("MAME 롬셋 zip 선택 (여러 개 가능)", "Pick MAME romset zips (one or more)"),
            Multiselect = true,
        };
        if (dlg.ShowDialog(this) == DialogResult.OK) LoadRoms(dlg.FileNames);
    }

    static bool IsBios(string zip) => Path.GetFileName(zip).Equals("neogeo.zip", StringComparison.OrdinalIgnoreCase);

    void LoadRoms(string[] zips)
    {
        try
        {
            // #404: the same zip picked twice converts once.
            var games = OutputFolder.Distinct(zips.Where(z => !IsBios(z))).OrderBy(z => Path.GetFileName(z), StringComparer.OrdinalIgnoreCase).ToArray();
            if (games.Length == 1) LoadRom(games[0]);
            else if (games.Length > 1) LoadBatch(games);
            else if (zips.Length > 0) LoadRom(zips[0]); /* only neogeo.zip: says it is the BIOS */
        }
        catch (Exception e)
        {
            // #436: Distinct calls GetFullPath, which fails on a path the OS refuses.
            Log(L("오류: ", "Error: ") + FailureText.LogLines(e));
            MessageBox.Show(this, FailureText.Plain(e), L("실패", "Failed"), MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    /// <summary>The fields that only make sense for one game are switched off while several are picked.</summary>
    void SetSingleFields(bool single)
    {
        titleBox.Enabled = iconBox.Enabled = bannerBox.Enabled = single;
        if (iconButtons != null) iconButtons.Enabled = single;
        if (bannerButtons != null) bannerButtons.Enabled = single;
        if (single) return;
        titleBox.Text = L("(게임마다 자동)", "(automatic for each game)");
        iconBox.Text = bannerBox.Text = "";
        SetPreview(iconPreview, null);
        SetPreview(bannerPreview, null);
    }

    void LoadBatch(string[] zips)
    {
        job = null;
        batch.Clear();
        Log("");
        foreach (var zip in zips)
        {
            var j = CiaJob.TryFromRomZip(zip);
            batch.Add(j);
            // #436: a plain exception has no code, so its raw Problem is the log's detail.
            if (j.Game == null) Log($"  ✘ {j.ProblemText}" + (j.Failure != null ? $" ({FailureText.Raw(j.Failure)})" : j.Problem != null ? $" ({j.Problem})" : ""));
            else if (j.BiosZip == null) Log($"  ✘ {j.RomName}: " + L("같은 폴더에 neogeo.zip 없음", "no neogeo.zip in the same folder"));
            else Log($"  ✔ {j.RomName}: {j.Title}");
        }
        int ok = batch.Count(Buildable), noBios = batch.Count(j => j.BiosZip == null);
        SetSingleFields(false);
        romBox.Text = L($"{batch.Count}개 선택", $"{batch.Count} zips");
        setLabel.Text = ok == batch.Count ? L($"✔ 모두 변환 가능 ({ok}개)", $"✔ all {ok} can be converted")
            : L($"변환 가능 {ok}개 / 불가 {batch.Count - ok}개 (아래 로그 참고)", $"{ok} can be converted, {batch.Count - ok} can't (see the log)");
        setLabel.ForeColor = ok == batch.Count ? Color.ForestGreen : ok > 0 ? Color.DarkOrange : Color.Firebrick;
        biosLabel.Text = noBios == 0 ? L("✔ neogeo.zip 발견", "✔ neogeo.zip found")
            : L($"✘ neogeo.zip 없는 폴더의 롬 {noBios}개", $"✘ {noBios} zips have no neogeo.zip next to them");
        biosLabel.ForeColor = noBios == 0 ? Color.ForestGreen : Color.Firebrick;
        outBox.Text = batch[0].OutputDir;
        buildButton.Text = L($"CIA {ok}개 만들기", $"Build {ok} CIAs");
        packButton.Text = L($"런처용 파일 {ok}개 만들기", $"{ok} launcher files");
        SetBuildEnabled(ok > 0);
        Log(L($"{batch.Count}개 선택: 변환 가능 {ok}개", $"{batch.Count} zips picked, {ok} can be converted"));
    }

    Neo3dsConverter.Region SelectedRegion => regionBox.SelectedIndex switch
    {
        1 => Neo3dsConverter.Region.Japan, 2 => Neo3dsConverter.Region.Usa, _ => Neo3dsConverter.Region.Europe,
    };

    static bool Buildable(CiaJob j) => j.Game != null && j.BiosZip != null;

    void PickOutput()
    {
        using var dlg = new FolderBrowserDialog { SelectedPath = outBox.Text };
        if (dlg.ShowDialog(this) == DialogResult.OK) outBox.Text = dlg.SelectedPath;
    }

    void LoadRom(string zip)
    {
        if (IsBios(zip))
        {
            Log(L("neogeo.zip은 바이오스입니다. 게임 롬 zip을 선택하세요.", "neogeo.zip is the BIOS. Pick a game zip."));
            return;
        }
        batch.Clear();
        SetSingleFields(true);
        buildButton.Text = L("CIA 만들기", "Build CIA");
        packButton.Text = L("런처용 파일 만들기", "Launcher file");
        job = CiaJob.TryFromRomZip(zip);
        romBox.Text = job.RomZip;
        titleBox.Text = job.Title;
        outBox.Text = job.OutputDir;
        biosLabel.Text = job.BiosZip != null ? L("✔ neogeo.zip 발견", "✔ neogeo.zip found") : L("✘ neogeo.zip 없음 (롬과 같은 폴더에 넣어 주세요)", "✘ no neogeo.zip (put it next to the game zip)");
        biosLabel.ForeColor = job.BiosZip != null ? Color.ForestGreen : Color.Firebrick;
        setLabel.Text = job.Game != null ? $"✔ {job.Game.Name} - {job.Game.Desc}" : "✘ " + job.ProblemText;
        setLabel.ForeColor = job.Game != null ? Color.ForestGreen : Color.Firebrick;
        SetBuildEnabled(job.BiosZip != null && job.Game != null);
        Log(L("선택: ", "Selected: ") + $"{Path.GetFileName(zip)}  (Title ID {job.TitleId})");
        // #329: the log gets the raw verdict and the plain line; the label above shows plain only.
        if (job.Game == null) Log(L("변환 불가: ", "Can't convert: ") + (job.Failure != null ? FailureText.LogLines(job.Failure) : job.Problem ?? ""));
        UpdatePreview();
    }

    void SetBuildEnabled(bool on) => buildButton.Enabled = packButton.Enabled = on;

    /// <summary>#255: CIAs built this session that still exist; gone files drop out of the list.</summary>
    List<SessionCia> SendTargets()
    {
        built.RemoveAll(b => !File.Exists(b.Path));
        return built;
    }

    /// <summary>#255: remembers a successful build. Launcher CIAs are included; .neo3ds files never are.</summary>
    void AddBuilt(string path, bool launcher)
    {
        if (!path.EndsWith(".cia", StringComparison.OrdinalIgnoreCase) || !File.Exists(path)) return;
        built.RemoveAll(b => string.Equals(b.Path, path, StringComparison.OrdinalIgnoreCase));
        built.Add(new SessionCia(Path.GetFullPath(path), launcher));
        RefreshSend();
        sendDialog?.RefreshSession(SendTargets());
    }

    /// <summary>#255: the dialog opens before anything is built, so the button is only off while busy.</summary>
    void RefreshSend() => sendButton.Enabled = !UseWaitCursor;

    static string Built(bool pack, string file) => pack
        ? L($"런처용 파일을 만들었습니다. SD 카드의 /neo3ds/games/ 폴더에 복사하세요 (런처 CIA가 설치돼 있어야 합니다).\n\n{file}",
            $"The launcher file is ready. Copy it to /neo3ds/games/ on the SD card (the launcher CIA must be installed).\n\n{file}")
        : L("CIA를 만들었습니다. [3DS로 보내기]로 바로 설치하거나, SD 카드에 복사해 FBI로 설치하세요.",
            "The CIA is ready. Use [Send to 3DS], or copy it to the SD card and install it with FBI.") + $"\n\n{file}";

    async Task BuildLauncherAsync()
    {
        string dir = OutputFolder.Resolve(outBox.Text);
        launcherButton.Enabled = false;
        SetBuilding(true);
        try
        {
            var builder = new CiaBuilder(msg => BeginInvoke(() => Log(msg)));
            string cia = await Task.Run(() => builder.BuildLauncher(dir));
            AddBuilt(cia, launcher: true);
            Log(L("FBI로 한 번만 설치하세요. 게임은 [런처용 파일 만들기]로 만든 .neo3ds 파일을 SD 카드의 /neo3ds/games/에 넣으면 목록에 나옵니다.",
                  "Install it once with FBI. Games appear in its list when their .neo3ds files (from [Launcher file]) are in /neo3ds/games/ on the SD card."));
            MessageBox.Show(this, L("런처 CIA를 만들었습니다.", "The launcher CIA is ready.") + $"\n\n{cia}", L("완료", "Done"), MessageBoxButtons.OK, MessageBoxIcon.Information);
        }
        catch (Exception e)
        {
            Log(L("오류: ", "Error: ") + FailureText.LogLines(e));
            MessageBox.Show(this, FailureText.Plain(e), L("실패", "Failed"), MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        finally
        {
            launcherButton.Enabled = true;
            SetBuilding(false);
        }
    }

    async Task BuildAsync(bool pack)
    {
        if (batch.Count > 0) { await BuildBatchAsync(pack); return; }
        if (job == null) return;
        job.Title = CurrentTitle;
        job.IconImage = IconImage;
        job.BannerImage = BannerImage;
        job.StartMvs = systemBox.SelectedIndex switch { 1 => false, 2 => true, _ => null };
        job.Region = SelectedRegion;
        job.OutputDir = OutputFolder.Resolve(outBox.Text);
        SetBuildEnabled(false);
        SetBuilding(true);
        try
        {
            var builder = new CiaBuilder(msg => BeginInvoke(() => Log(msg)));
            string file = await Task.Run(() => pack ? builder.BuildPack(job) : builder.Build(job));
            if (!pack)
            {
                AddBuilt(file, launcher: false);
                Log(L("[3DS로 보내기]로 바로 설치하거나, SD 카드에 복사해 FBI로 설치하세요.", "Use [Send to 3DS], or copy it to the SD card and install it with FBI."));
            }
            MessageBox.Show(this, Built(pack, file), L("완료", "Done"), MessageBoxButtons.OK, MessageBoxIcon.Information);
        }
        catch (Exception e)
        {
            Log(L("오류: ", "Error: ") + FailureText.LogLines(e));
            MessageBox.Show(this, FailureText.Plain(e), L("실패", "Failed"), MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        finally
        {
            SetBuildEnabled(true);
            SetBuilding(false);
        }
    }

    async Task BuildBatchAsync(bool pack)
    {
        var jobs = batch.Where(Buildable).ToList();
        bool? startMvs = systemBox.SelectedIndex switch { 1 => false, 2 => true, _ => null };
        var done = new List<string>();
        var files = new List<string>();
        var failed = new List<FailureText.BatchFailure>();
        string title = Text;
        string outDir = OutputFolder.Resolve(outBox.Text);
        var reservedNames = new HashSet<string>(OperatingSystem.IsWindows() ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal);
        string extension = pack ? ".neo3ds" : ".cia";
        SetBuildEnabled(false);
        SetBuilding(true);
        using var spare = ParallelLimit.ForBatch(); // #403: one core stays with the window
        try
        {
            for (int i = 0; i < jobs.Count; i++)
            {
                var j = jobs[i];
                j.StartMvs = startMvs;
                j.Region = SelectedRegion;
                j.OutputDir = outDir;
                Log("");
                Log($"[{i + 1}/{jobs.Count}] {j.RomName} - {j.Title}");
                Text = $"[{i + 1}/{jobs.Count}] {j.RomName} - {title}";
                bool completed = false;
                try
                {
                    // #436: per-item preparation inside the try, so one failure counts that game failed.
                    j.OutputName = OutputFolder.ReserveBatchOutputName(j, outDir, extension, reservedNames);
                    var builder = new CiaBuilder(msg => BeginInvoke(() => Log(msg)));
                    string file = await Task.Run(() => pack ? builder.BuildPack(j) : builder.Build(j));
                    completed = true;
                    if (!pack) AddBuilt(file, launcher: false);
                    files.Add(file);
                    done.Add(j.RomName);
                }
                catch (Exception e)
                {
                    if (!completed && j.OutputName != null) reservedNames.Remove(j.OutputName);
                    // #329: the summary names the catalog romset and the code; raw goes to the log.
                    Log(L("오류: ", "Error: ") + FailureText.LogLines(e));
                    failed.Add(FailureText.BatchFailure.Of(j, e));
                }
            }
            // #404: two or more results go into one batch folder under the output folder.
            OutputFolder.Result gathered;
            try { gathered = OutputFolder.Gather(outDir, files, DateTime.Now); }
            catch (Exception e)
            {
                // #436: a path the folder cannot be made from still shows the done window, with a warning.
                Log(L("오류: ", "Error: ") + FailureText.LogLines(e));
                gathered = new OutputFolder.Result(null, files, FailureText.Plain(e));
            }
            if (!pack) foreach (var file in gathered.Paths) AddBuilt(file, launcher: false); // the moved CIAs stay sendable
            Log("");
            Log(L($"끝: 성공 {done.Count}개, 실패 {failed.Count}개", $"Finished: {done.Count} built, {failed.Count} failed"));
            if (gathered.Folder != null) Log(L("묶음 폴더: ", "Batch folder: ") + gathered.Folder);
            if (gathered.Warning != null) Log(gathered.Warning);
            if (!pack) Log(L("[3DS로 보내기]로 바로 설치하거나, SD 카드에 복사해 FBI로 설치하세요.", "Use [Send to 3DS], or copy them to the SD card and install them with FBI."));
            string msg = (pack ? L($"런처용 파일 {done.Count}개를 만들었습니다. SD 카드의 /neo3ds/games/에 복사하세요.", $"{done.Count} launcher files are ready. Copy them to /neo3ds/games/ on the SD card.")
                : L($"CIA {done.Count}개를 만들었습니다. [3DS로 보내기]에서 보낼 CIA를 고르세요.", $"{done.Count} CIAs are ready. Pick the CIAs to send in [Send to 3DS].")) + $"\n\n{gathered.Folder ?? outDir}";
            if (gathered.Warning != null) msg += "\n\n" + gathered.Warning;
            if (failed.Count > 0) msg += "\n\n" + FailureText.Batch(failed);
            if (gathered.Folder != null) OutputFolder.Open(gathered.Folder);
            ShowDone(msg, failed.Count > 0 || gathered.Warning != null, gathered.Folder);
        }
        finally
        {
            Text = title;
            SetBuildEnabled(true);
            SetBuilding(false);
        }
    }

    /// <summary>#404: the batch done window. With a batch folder it has [Open folder], which opens
    /// the folder again and leaves the window up; OK closes it.</summary>
    void ShowDone(string msg, bool warning, string? folder)
    {
        if (folder == null)
        {
            MessageBox.Show(this, msg, L("완료", "Done"), MessageBoxButtons.OK, warning ? MessageBoxIcon.Warning : MessageBoxIcon.Information);
            return;
        }
        var open = new TaskDialogButton(L("폴더 열기", "Open folder")) { AllowCloseDialog = false };
        open.Click += (_, _) => OutputFolder.Open(folder);
        var page = new TaskDialogPage
        {
            Caption = L("완료", "Done"),
            Text = msg,
            Icon = warning ? TaskDialogIcon.Warning : TaskDialogIcon.Information,
            Buttons = { open, TaskDialogButton.OK },
            DefaultButton = TaskDialogButton.OK,
        };
        TaskDialog.ShowDialog(this, page);
    }

    /// <summary>#255: one window for the session's CIAs and a dropped or picked file.</summary>
    void SendTo3ds()
    {
        if (sendDialog is { IsDisposed: false })
        {
            sendDialog.Activate();
            return;
        }
        var addresses = LanSender.LanAddresses();
        if (addresses.Count == 0)
        {
            MessageBox.Show(this, L("같은 네트워크에 연결된 LAN 주소를 찾지 못했습니다. PC와 3DS를 같은 공유기에 연결하세요.",
                                    "No LAN address found. Connect the PC and the 3DS to the same router."),
                L("3DS로 보내기", "Send to 3DS"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        var dlg = new SendDialog(SendTargets(), addresses);
        sendDialog = dlg;
        dlg.FormClosed += (_, _) =>
        {
            sendDialog = null;
            Log(L("3DS 전송을 멈췄습니다.", "Stopped sending to the 3DS."));
        };
        dlg.Show(this);
    }

    /// <summary>#402: build work in progress: wait cursor on, and the log follows its end. On the way
    /// out the last batch is written first, while it still follows, so the finished log shows the end.</summary>
    internal void SetBuilding(bool on)
    {
        if (!on) FlushLog();
        logFollowsEnd = on;
        UseWaitCursor = on;
        RefreshSend();
    }

    /// <summary>#402: appends one line to the next batch; any thread may call this.</summary>
    internal void Log(string s) => logBuffer.Add(s);

    /// <summary>#402: writes the lines collected since the last batch. The 100ms timer calls this;
    /// a test calls it directly. One write per batch keeps a long batch off the UI thread.</summary>
    internal void FlushLog()
    {
        var update = logBuffer.Drain();
        if (update.Empty) return;

        // Read before the text changes. AppendText moves the caret to the end, which the edit
        // control may scroll into view, so a reader scrolled up gets their line put back either way;
        // a trim moves every line up by TopShift.
        int top = FirstVisibleLine();

        if (update.Rewrite) logBox.Text = logBuffer.Text;
        else logBox.AppendText(logBuffer.Batch(update.Added));

        if (logFollowsEnd) ScrollToLogEnd();
        else ScrollToLine(Math.Max(0, top - update.TopShift));
    }

    /// <summary>#402: 0-based index of the top visible line; the edit control scrolls in whole lines.
    /// A box that has no handle yet has not been shown, so its top line is 0.</summary>
    int FirstVisibleLine() => logBox.IsHandleCreated ? (int)SendMessage(logBox.Handle, EM_GETFIRSTVISIBLELINE, 0, 0) : 0;

    /// <summary>#402: puts a line at the top of the log.</summary>
    void ScrollToLine(int line)
    {
        if (logBox.IsHandleCreated) SendMessage(logBox.Handle, EM_LINESCROLL, 0, line - FirstVisibleLine());
    }

    const int EM_GETFIRSTVISIBLELINE = 0xCE;
    const int EM_LINESCROLL = 0xB6;

    /// <summary>#402: puts the caret after the last line, which scrolls the box to its end.</summary>
    void ScrollToLogEnd()
    {
        if (!logBox.IsHandleCreated) return;
        logBox.SelectionStart = logBox.TextLength;
        logBox.SelectionLength = 0;
        logBox.ScrollToCaret();
    }

    [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Auto)]
    static extern IntPtr SendMessage(IntPtr hWnd, int msg, int wParam, int lParam);

    /// <summary>#402: the log box itself, so the Windows-only tests can read and scroll it.</summary>
    internal TextBox LogBox => logBox;
}

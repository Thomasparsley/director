#!/usr/bin/env -S dotnet --
#:property TargetFramework=net11.0
#:property LangVersion=15
#:property Nullable=enable
#:property TreatWarningsAsErrors=true
#:property WarningsNotAsErrors=NU1903

// Local CI: the one command that says whether the working tree is fit to merge.
// The steps live in .github/workflows/lci.yml and are run by nektos/act in host mode, one job each: deps, lint, typecheck, test, integration, e2e (a failed job skips the jobs after it).
// act prints every job and step with its own result; this script only runs act and then, on request, signs off.
// The workflow never runs on GitHub (workflow_dispatch only, and its jobs are skipped unless LOCAL_CI is set, which this script does for act). Publishing stays on GitHub: .github/workflows/release.yml, on a v<major>.<minor>.<patch> tag.
// With --signoff, an all-green run ends with `gh signoff lint|typecheck|test|integration|e2e` and the bare `gh signoff`, which post the `signoff/<job>` and `signoff` commit statuses on HEAD (the deps job is a prerequisite, not signed off) (basecamp/gh-signoff; needs `gh extension install basecamp/gh-signoff`).
// Require them all with `gh signoff install lint typecheck test integration e2e`.
// There is no signed attestation: the status is the merge gate, and it only says that someone with push access ran this script. HEAD must be pushed and the tree clean (gh signoff checks both).
// A run restricted to some jobs never signs off.
// Needs `act` (brew install act). Usage: dotnet run ci/lci.cs [-- --job test]... [--signoff]   (job names: deps, lint, typecheck, test, integration, e2e)
// Exit codes: 0 every job passed, 1 a job or the sign-off failed, 64 bad arguments.

using System.Diagnostics;

string[] all = ["deps", "lint", "typecheck", "test", "integration", "e2e"];
// The jobs that get a `signoff/<job>` status; deps only has to pass first.
string[] signed = [.. all.Skip(1)];

// The ci/ folder is next to the repository root.
var root = Path.GetFullPath(Path.Combine(Path.GetDirectoryName((string)AppContext.GetData("EntryPointFilePath")!)!, ".."));
var jobs = args.Where((_, index) => index > 0 && args[index - 1] == "--job").ToList();
var signoff = args.Contains("--signoff");
if (args.Length != jobs.Count * 2 + (signoff ? 1 : 0) || jobs.Except(all).Any() || (signoff && jobs.Count > 0)) {
    Console.Error.WriteLine($"usage: lci.cs [-- --job {string.Join('|', all)}]... | [--signoff]   (a partial run never signs off)");
    return 64;
}

var act = new List<string> { "workflow_dispatch", "--workflows", ".github/workflows/lci.yml", "-P", "self-hosted=-self-hosted", "--var", "LOCAL_CI=true", "--var", $"REPO_DIR={root}" };
act.AddRange(jobs.SelectMany(job => new[] { "--job", job }));
if (Run("act", act) != 0) {
    Console.Error.WriteLine("lci: FAILED; see the failed jobs above (act is installed with `brew install act`)");
    return 1;
}

Console.WriteLine("lci: all jobs passed");
if (signoff) {
    // One status per signed-off job, then the bare `signoff` aggregate.
    var failed = signed.Select(job => new[] { job }).Append([]).Count(status => Run("gh", ["signoff", .. status]) != 0);
    return failed == 0 ? 0 : 1;
}

return 0;

int Run(string program, IEnumerable<string> arguments) {
    using var process = Process.Start(new ProcessStartInfo(program, arguments) { WorkingDirectory = root });
    process!.WaitForExit();
    return process.ExitCode;
}

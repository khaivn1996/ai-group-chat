param([switch]$Remove)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
if ($root.Contains(';')) {
    throw 'The repository path cannot contain a semicolon.'
}

function Test-Root([string]$entry) {
    $expanded = [Environment]::ExpandEnvironmentVariables($entry.Trim().Trim('"'))
    return $expanded.TrimEnd([char[]]'\/') -eq $root.TrimEnd([char[]]'\/')
}

function Update-Path([string]$value) {
    $entries = @($value -split ';')
    if ($Remove) {
        return (($entries | Where-Object { -not (Test-Root $_) }) -join ';')
    }
    if ($entries | Where-Object { Test-Root $_ }) {
        return $value
    }
    if (-not $value) { return $root }
    if ($value.EndsWith(';')) { return $value + $root }
    return $value + ';' + $root
}

# Preserve existing expandable variables and the registry value type.
$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
try {
    $old = $key.GetValue('Path', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    $kind = if ($null -eq $old) { [Microsoft.Win32.RegistryValueKind]::ExpandString } else { $key.GetValueKind('Path') }
    if ($kind -notin @([Microsoft.Win32.RegistryValueKind]::String, [Microsoft.Win32.RegistryValueKind]::ExpandString)) {
        throw 'Unsupported user PATH registry value type.'
    }
    $new = Update-Path $old
    $changed = $new -cne [string]$old
    if ($changed) { $key.SetValue('Path', $new, $kind) }
} finally {
    $key.Dispose()
}

# Also update this PowerShell session and notify Windows of persistent changes.
$env:Path = Update-Path $env:Path
if ($changed) {
    if (-not ('AIGroupChat.PathNotification' -as [type])) {
        Add-Type -Namespace AIGroupChat -Name PathNotification -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
public static extern System.IntPtr SendMessageTimeout(
    System.IntPtr hWnd, uint msg, System.UIntPtr wParam, string lParam,
    uint flags, uint timeout, out System.UIntPtr result);
'@
    }
    $result = [UIntPtr]::Zero
    [void][AIGroupChat.PathNotification]::SendMessageTimeout(
        [IntPtr]0xffff, 0x001a, [UIntPtr]::Zero, 'Environment', 2, 1000, [ref]$result)
}

if ($Remove) {
    Write-Host '[OK] Repository removed from user PATH. Reopen other terminals.'
} else {
    Write-Host '[OK] AI Group Chat added to user PATH. Run: ai-group-chat --tray'
    Write-Host 'Reopen other terminals if they do not recognize the command.'
}

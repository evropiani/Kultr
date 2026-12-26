// Kultr's little helper for the volume of a Windows computer, which Electron
// can't get at. volume.cjs starts it and talks to it in lines of text:
//
//   in    set 40      the volume is to be 40 %
//   out   40          the volume is 40 % now (at the start, and on any change)
//   out   none        there is nothing that plays sound
//
// It ends when Kultr does. Built by scripts/prepare.mjs with the C# compiler
// that is part of Windows, so it keeps to what that one knows (C# 5).

using System;
using System.Runtime.InteropServices;
using System.Threading;

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class DeviceEnumerator { }

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDeviceEnumerator
{
    [PreserveSig] int EnumAudioEndpoints(int flow, int states, out IntPtr devices);
    [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IDevice device);
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDevice
{
    [PreserveSig] int Activate(ref Guid id, int context, IntPtr parameters, [MarshalAs(UnmanagedType.IUnknown)] out object result);
}

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IEndpointVolume
{
    [PreserveSig] int RegisterControlChangeNotify(IntPtr notify);
    [PreserveSig] int UnregisterControlChangeNotify(IntPtr notify);
    [PreserveSig] int GetChannelCount(out uint count);
    [PreserveSig] int SetMasterVolumeLevel(float level, ref Guid context);
    [PreserveSig] int SetMasterVolumeLevelScalar(float level, ref Guid context);
    [PreserveSig] int GetMasterVolumeLevel(out float level);
    [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
    [PreserveSig] int SetChannelVolumeLevel(uint channel, float level, ref Guid context);
    [PreserveSig] int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid context);
    [PreserveSig] int GetChannelVolumeLevel(uint channel, out float level);
    [PreserveSig] int GetChannelVolumeLevelScalar(uint channel, out float level);
    [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
    [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
}

static class Program
{
    const int Render = 0, Multimedia = 1, InProcess = 1, LookEveryMs = 400;

    static readonly object gate = new object();
    static string last = "";
    static bool asked;

    // The device can change at any time (headphones), so it is looked up anew.
    static IEndpointVolume Current()
    {
        var enumerator = (IDeviceEnumerator)new DeviceEnumerator();
        IDevice device;
        if (enumerator.GetDefaultAudioEndpoint(Render, Multimedia, out device) != 0 || device == null) return null;
        object volume;
        Guid id = typeof(IEndpointVolume).GUID;
        return device.Activate(ref id, InProcess, IntPtr.Zero, out volume) == 0 ? (IEndpointVolume)volume : null;
    }

    static string Read()
    {
        try
        {
            IEndpointVolume volume = Current();
            float level;
            bool mute;
            if (volume == null || volume.GetMasterVolumeLevelScalar(out level) != 0) return "none";
            if (volume.GetMute(out mute) == 0 && mute) return "0";
            return ((int)Math.Round(level * 100)).ToString();
        }
        catch (Exception)
        {
            return "none";
        }
    }

    static void Set(int percent)
    {
        try
        {
            IEndpointVolume volume = Current();
            if (volume == null) return;
            Guid none = Guid.Empty;
            volume.SetMasterVolumeLevelScalar(Math.Max(0, Math.Min(100, percent)) / 100f, ref none);
            if (percent > 0) volume.SetMute(false, ref none);
        }
        catch (Exception) { }
    }

    static void Tell()
    {
        lock (gate)
        {
            string now = Read();
            // An order is always answered, also when it changed nothing.
            if (now == last && !asked) return;
            asked = false;
            last = now;
            Console.Out.WriteLine(now);
            Console.Out.Flush();
        }
    }

    [MTAThread]
    static void Main()
    {
        var look = new Thread(() =>
        {
            for (;;)
            {
                Tell();
                Thread.Sleep(LookEveryMs);
            }
        });
        look.IsBackground = true;
        look.Start();
        string line;
        while ((line = Console.In.ReadLine()) != null)
        {
            int percent;
            if (!line.StartsWith("set ") || !int.TryParse(line.Substring(4), out percent)) continue;
            lock (gate)
            {
                Set(percent);
                asked = true;
            }
            Tell();
        }
    }
}

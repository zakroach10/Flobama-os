// Build on macOS using the official NDI SDK (not redistributed).
#include <Processing.NDI.Lib.h>
#include <algorithm>
#include <cerrno>
#include <poll.h>
#include <signal.h>
#include <sstream>
#include <unistd.h>
#include <chrono>
#include <cstdint>
#include <cmath>
#include <iostream>
#include <stdexcept>
#include <memory>
#include <string>
#include <vector>
using Clock = std::chrono::steady_clock;

struct Runtime {
  Runtime() { if (!NDIlib_initialize()) throw std::runtime_error("NDI initialization failed"); }
  ~Runtime() { NDIlib_destroy(); }
};
struct Finder {
  NDIlib_find_instance_t ptr;
  Finder() {
    NDIlib_find_create_t config{};
    config.show_local_sources = true;
    ptr = NDIlib_find_create_v2(&config);
    if (!ptr) throw std::runtime_error("NDI discovery failed");
  }
  ~Finder() { NDIlib_find_destroy(ptr); }
};
struct Source { std::string name, address; };
static Source discover(const std::string& target) {
  Finder finder;
  auto deadline = Clock::now() + std::chrono::seconds(5);
  while (Clock::now() < deadline) {
    NDIlib_find_wait_for_sources(finder.ptr, 250);
    uint32_t n = 0;
    const auto sources = NDIlib_find_get_current_sources(finder.ptr, &n);
    std::vector<Source> matches;
    for (uint32_t i=0; i<n; i++) if (sources[i].p_ndi_name && target == sources[i].p_ndi_name)
      matches.push_back({sources[i].p_ndi_name, sources[i].p_url_address ? sources[i].p_url_address : ""});
    if (matches.size() > 1) throw std::runtime_error("Ambiguous NDI source name");
    if (matches.size() == 1) return matches[0];
  }
  throw std::runtime_error("Exact NDI camera not found");
}
struct Receiver {
  NDIlib_recv_instance_t ptr;
  explicit Receiver(const Source& source) {
    NDIlib_recv_create_v3_t cfg{};
    cfg.source_to_connect_to.p_ndi_name = source.name.c_str();
    cfg.source_to_connect_to.p_url_address = source.address.empty() ? nullptr : source.address.c_str();
    cfg.color_format = NDIlib_recv_color_format_BGRX_BGRA;
    cfg.bandwidth = NDIlib_recv_bandwidth_highest;
    cfg.allow_video_fields = false;
    cfg.p_ndi_recv_name = "FloBama Room View";
    ptr = NDIlib_recv_create_v3(&cfg);
    if (!ptr) throw std::runtime_error("NDI receiver failed");
  }
  ~Receiver() { NDIlib_recv_destroy(ptr); }
};

// Local-only worker. Its authenticated parent supplies bounded velocity samples.
static volatile sig_atomic_t roomQuit = 0;
static void roomSignal(int) { roomQuit = 1; }

static void runRoomPtz(Receiver& recv) {
  signal(SIGTERM, roomSignal);
  signal(SIGINT, roomSignal);
  // Avoid termination on a closed parent stdout pipe before stopping the motor.
  signal(SIGPIPE, SIG_IGN);
  const auto setupDeadline = Clock::now() + std::chrono::seconds(5);
  while (!roomQuit && Clock::now() < setupDeadline && !NDIlib_recv_ptz_is_supported(recv.ptr)) {
    NDIlib_recv_capture_v3(recv.ptr, nullptr, nullptr, nullptr, 100);
  }
  if (roomQuit || !NDIlib_recv_ptz_is_supported(recv.ptr)) throw std::runtime_error("Camera did not announce native NDI PTZ support");
  auto stop = [&recv] {
    bool panTilt = NDIlib_recv_ptz_pan_tilt_speed(recv.ptr, 0.f, 0.f);
    bool zoom = NDIlib_recv_ptz_zoom_speed(recv.ptr, 0.f);
    return panTilt && zoom;
  };
  struct StopOnExit {
    decltype(stop)& fn;
    ~StopOnExit() { fn(); }
  } guard{stop};
  bool moving = false;
  auto deadline = Clock::now();
  std::string line;
  auto process = [&] {
    if (line == "stop") {
      moving = false;
      std::cout << (stop() ? "stopped" : "error") << std::endl;
      return;
    }
    std::istringstream in(line);
    std::string op, extra;
    in >> op;
    if (op == "recall") {
      int slot = -1;
      moving = false;
      const bool valid = (in >> slot) && !(in >> extra) && slot >= 0 && slot <= 99;
      // Recall an existing camera position at a moderate speed.
      const bool stopped = stop();
      const bool ok = valid && stopped && NDIlib_recv_ptz_recall_preset(recv.ptr, slot, .35f);
      std::cout << (ok ? "recalled" : "error") << std::endl;
      return;
    }
    if (op == "store") {
      int slot = -1;
      const bool valid = (in >> slot) && !(in >> extra) && slot >= 0 && slot <= 99;
      // Do not capture while driving the camera. The parent independently
      // checks active-viewer authorization and explicit overwrite confirmation.
      const bool ok = valid && !moving && stop() && NDIlib_recv_ptz_store_preset(recv.ptr, slot);
      std::cout << (ok ? "stored" : "error") << std::endl;
      return;
    }
    float pan = 0, tilt = 0, zoom = 0;
    if (op != "move" || !(in >> pan >> tilt >> zoom) || (in >> extra) ||
        !std::isfinite(pan) || !std::isfinite(tilt) || !std::isfinite(zoom) ||
        std::abs(pan) > 1 || std::abs(tilt) > 1 || std::abs(zoom) > 1) {
      stop(); moving = false;
      std::cout << "error" << std::endl;
      return;
    }
    const bool panTilt = NDIlib_recv_ptz_pan_tilt_speed(recv.ptr, pan, tilt);
    const bool zoomed = NDIlib_recv_ptz_zoom_speed(recv.ptr, zoom);
    if (!panTilt || !zoomed) {
      stop(); moving = false;
      std::cout << "error" << std::endl;
      return;
    }
    moving = true;
    deadline = Clock::now() + std::chrono::milliseconds(450);
    std::cout << "moving" << std::endl;
  };
  std::cout << "ready" << std::endl;
  while (!roomQuit && std::cout.good()) {
    if (moving && Clock::now() >= deadline) { stop(); moving = false; }
    pollfd fd{STDIN_FILENO, POLLIN, 0};
    const int result = poll(&fd, 1, 40);
    if (result < 0) { if (errno == EINTR) continue; break; }
    if (result == 0) continue;
    if (fd.revents & (POLLHUP | POLLERR | POLLNVAL)) break;
    if (!(fd.revents & POLLIN)) continue;
    char chunk[128];
    const auto n = read(STDIN_FILENO, chunk, sizeof(chunk));
    if (n <= 0) { if (n < 0 && errno == EINTR) continue; break; }
    for (ssize_t i = 0; i < n; ++i) {
      if (chunk[i] == '\n') {
        process();
        line.clear();
      } else {
        if (line.size() >= 96) throw std::runtime_error("PTZ sample exceeded the allowed size");
        line.push_back(chunk[i]);
      }
    }
  }
}
// A single video-only 16:9 I420 stream over stdout. Frames are never written to disk.
static bool runRoomVideo(Receiver& recv, int firstFrameMs = 5000) {
  constexpr int W = 1280, H = 720;
  constexpr size_t Luma = W * H, Chroma = Luma / 4;
  std::vector<uint8_t> i420(Luma + Chroma * 2);
  auto next = Clock::now(), last = next;
  bool sent = false;
  while (std::cout.good()) {
    if (!sent && Clock::now() - last >= std::chrono::milliseconds(firstFrameMs)) return false;
    NDIlib_video_frame_v2_t frame{};
    if (NDIlib_recv_capture_v3(recv.ptr, &frame, nullptr, nullptr, 150) != NDIlib_frame_type_video) {
      if (sent && Clock::now() - last > std::chrono::seconds(5)) throw std::runtime_error("No room video frames");
      continue;
    }
    const auto now = Clock::now();
    const bool good = frame.p_data && frame.xres >= 16 && frame.xres <= 7680 &&
      frame.yres >= 16 && frame.yres <= 4320 && frame.line_stride_in_bytes >= frame.xres * 4 &&
      (frame.FourCC == NDIlib_FourCC_video_type_BGRX || frame.FourCC == NDIlib_FourCC_video_type_BGRA);
    if (good) last = now;
    if (good && now >= next) {
      next = now + std::chrono::microseconds(32600);
      // Letterbox non-16:9 sources, then sample luma and average 2x2 chroma.
      int ww = W, hh = H;
      if (frame.xres * H > W * frame.yres) hh = ((W * frame.yres / frame.xres) / 2) * 2;
      else ww = ((H * frame.xres / frame.yres) / 2) * 2;
      const int x0 = (W - ww) / 2, y0 = (H - hh) / 2;
      const auto sample = [&](int x,int y,int& b,int& g,int& r) {
        if (x < x0 || x >= x0 + ww || y < y0 || y >= y0 + hh) {
          b = g = r = 0; return;
        }
        const size_t at = static_cast<size_t>((y-y0)*frame.yres/hh)*frame.line_stride_in_bytes +
          static_cast<size_t>((x-x0)*frame.xres/ww)*4;
        b = frame.p_data[at]; g = frame.p_data[at+1]; r = frame.p_data[at+2];
      };
      for(int y=0; y<H; y+=2) for(int x=0; x<W; x+=2) {
        int rr=0,gg=0,bb=0;
        for(int dy=0;dy<2;dy++) for(int dx=0;dx<2;dx++){
          int b,g,r;
          sample(x+dx,y+dy,b,g,r);
          rr+=r;gg+=g;bb+=b;
          i420[(y+dy)*W+x+dx] = static_cast<uint8_t>(std::clamp(((66*r+129*g+25*b+128)>>8)+16,16,235));
        }
        const size_t uv=(y/2)*(W/2)+x/2;
        i420[Luma+uv]=static_cast<uint8_t>(std::clamp(((-38*rr-74*gg+112*bb+512)>>10)+128,16,240));
        i420[Luma+Chroma+uv]=static_cast<uint8_t>(std::clamp(((112*rr-94*gg-18*bb+512)>>10)+128,16,240));
      }
      NDIlib_recv_free_video_v2(recv.ptr,&frame);
      std::cout.write(reinterpret_cast<char*>(i420.data()),i420.size()).flush();
      sent = true;
    } else {
      NDIlib_recv_free_video_v2(recv.ptr,&frame);
    }
  }
  return sent;
}
int main(int argc,const char* argv[]) {
  try {
    if (argc == 2 && std::string(argv[1]) == "room-preset-store-version") {
      std::cout << "room-preset-store-v1" << std::endl;
      return 0;
    }
    if(argc<3 || argc>4) throw std::runtime_error("Expected a Room View mode and an exact source name");
    const std::string mode=argv[1];
    if (mode=="room-ptz" && argc==3) {
      Runtime runtime;
      Receiver receiver(discover(argv[2]));
      runRoomPtz(receiver);
      return 0;
    }
    if (mode!="room-video") throw std::runtime_error("Unsupported Room View command");
    Runtime runtime;
    if (argc==4) {
      // From the booth's own unique exact-name discovery. No hot fallback
      // after frames start; the normal disconnect behavior still applies.
      try {
        auto cached = std::make_unique<Receiver>(Source{argv[2], argv[3]});
        if (runRoomVideo(*cached, 2500)) return 0;
      } catch (const std::runtime_error& error) {
        if (std::string(error.what()) != "NDI receiver failed") throw;
      }
    }
    Receiver receiver(discover(argv[2]));
    if (!runRoomVideo(receiver)) throw std::runtime_error("No room video frames");
    return 0;
  } catch(const std::exception& error) {
    std::cerr << error.what() << '\n'; return 1;
  }
}

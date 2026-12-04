#include <errno.h>
#include <stdarg.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

#include "pmet.h"

void die(const char* format, ...) {
  va_list args;
  va_start(args, format);
  fputs("error: ", stderr);
  vfprintf(stderr, format, args);
  fputc('\n', stderr);
  va_end(args);
  exit(EXIT_FAILURE);
}

void* xmalloc(size_t size) {
  void* ptr = malloc(size ? size : 1);
  if (!ptr)
    die("out of memory (%zu bytes)", size);
  return ptr;
}

void* xcalloc(size_t count, size_t size) {
  void* ptr = calloc(count ? count : 1, size ? size : 1);
  if (!ptr)
    die("out of memory (%zu x %zu bytes)", count, size);
  return ptr;
}

void* xrealloc(void* ptr, size_t size) {
  void* out = realloc(ptr, size ? size : 1);
  if (!out)
    die("out of memory (%zu bytes)", size);
  return out;
}

char* xstrndup(const char* text, size_t length) {
  char* out = xmalloc(length + 1);
  memcpy(out, text, length);
  out[length] = '\0';
  return out;
}

char* read_file(const char* path, size_t* length) {
  FILE* file = fopen(path, "rb");
  if (!file)
    die("cannot open %s: %s", path, strerror(errno));
  size_t capacity = 1 << 16, size = 0;
  char* data = xmalloc(capacity);
  for (;;) {
    size += fread(data + size, 1, capacity - size - 1, file);
    if (size < capacity - 1)
      break;
    capacity *= 2;
    data = xrealloc(data, capacity);
  }
  if (ferror(file))
    die("error reading %s", path);
  fclose(file);
  data[size] = '\0';
  if (strlen(data) != size)
    die("%s contains NUL bytes; is it a text file?", path);
  if (length)
    *length = size;
  return data;
}

char* next_line(char** cursor) {
  char* line = *cursor;
  if (!line || !*line)
    return NULL;
  char* end = strchr(line, '\n');
  if (end) {
    *cursor = end + 1;
  } else {
    end = line + strlen(line);
    *cursor = end;
  }
  *end = '\0';
  if (end > line && end[-1] == '\r')
    end[-1] = '\0';
  return line;
}

void make_directories(const char* path) {
  char* copy = xstrndup(path, strlen(path));
  for (char* p = copy + 1;; p++) {
    if (*p == '/' || *p == '\0') {
      const char saved = *p;
      *p = '\0';
      if (mkdir(copy, 0777) != 0 && errno != EEXIST)
        die("cannot create directory %s: %s", copy, strerror(errno));
      *p = saved;
      if (!saved)
        break;
    }
  }
  struct stat info;
  if (stat(copy, &info) != 0 || !S_ISDIR(info.st_mode))
    die("%s is not a directory", copy);
  free(copy);
}
